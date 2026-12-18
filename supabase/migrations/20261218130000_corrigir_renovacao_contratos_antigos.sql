-- Corrige a renovacao de contratos antigos, cadastrados sem a duracao (ou com a duracao
-- diferente das datas): os meses novos eram criados a partir do inicio do contrato.
-- Agora a duracao total sai sempre das datas de inicio e fim.

create or replace function private.meses_contrato(p_inicio date, p_fim date)
returns int language sql immutable set search_path = '' as $$
  select greatest(0, (extract(year from age(p_fim, p_inicio)) * 12 + extract(month from age(p_fim, p_inicio))
    + case when extract(day from age(p_fim, p_inicio)) >= 15 then 1 else 0 end)::int);
$$;
revoke execute on function private.meses_contrato(date, date) from public, anon;
grant execute on function private.meses_contrato(date, date) to authenticated;

create or replace function public.renovar_contrato(p_contrato_id uuid, p_meses int, p_valor_aluguel numeric)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_atual public.contratos; v_contrato public.contratos;
  v_inicio_prorrogacao date; v_duracao int; v_mes_base date; v_mes date; v_i int;
  v_bruto numeric(12,2); v_valor numeric(12,2);
begin
  if not (select private.tem_papel(array['admin','corretor'])) then raise exception 'Sem permissao para alterar contratos.'; end if;
  select * into v_atual from public.contratos where id = p_contrato_id for update;
  if not found then raise exception 'Contrato nao encontrado.'; end if;
  if v_atual.tipo not in ('aluguel','administracao') then raise exception 'Somente contratos de locacao podem ser renovados.'; end if;
  if coalesce(p_meses,0) < 1 or p_meses > 60 then raise exception 'A prorrogacao deve ter entre 1 e 60 meses.'; end if;
  if p_valor_aluguel is not null and p_valor_aluguel <= 0 then raise exception 'Informe um valor de aluguel maior que zero.'; end if;

  v_inicio_prorrogacao := coalesce(v_atual.vigencia_final, (v_atual.data_inicio + make_interval(months => coalesce(v_atual.duracao_meses,0)))::date);
  v_duracao := private.meses_contrato(v_atual.data_inicio, v_inicio_prorrogacao);
  if v_duracao + p_meses > 240 then raise exception 'A duracao total do contrato passaria de 240 meses. Faca um contrato novo.'; end if;

  update public.contratos set
    duracao_meses = v_duracao + p_meses,
    vigencia_final = (v_inicio_prorrogacao + make_interval(months => p_meses))::date,
    valor_aluguel = coalesce(p_valor_aluguel, valor_aluguel),
    nao_renovar = false,
    status = 'ativo'
  where id = p_contrato_id
  returning * into v_contrato;

  if v_contrato.tipo = 'administracao' then
    v_mes_base := (date_trunc('month', v_contrato.data_inicio) + make_interval(months => v_duracao))::date;
    v_bruto := coalesce(v_contrato.valor_aluguel,0);
    v_valor := round(v_bruto * coalesce(v_contrato.percentual_administracao,10) / 100, 2);
    for v_i in 0 .. p_meses - 1 loop
      v_mes := (v_mes_base + make_interval(months => v_i))::date;
      insert into public.pagamentos_mensais (contrato_id, mes_referencia, valor_bruto, valor, data_vencimento, status)
      values (p_contrato_id, v_mes, v_bruto, v_valor, private.data_vencimento_mes(v_mes, v_contrato.dia_pagamento), 'pendente')
      on conflict (contrato_id, mes_referencia) do update set valor_bruto = excluded.valor_bruto, valor = excluded.valor
        where public.pagamentos_mensais.status <> 'pago' and public.pagamentos_mensais.asaas_charge_id is null;
    end loop;
  end if;
  return to_jsonb(v_contrato);
end; $$;

create or replace function public.desfazer_renovacao(p_contrato_id uuid, p_meses int, p_valor_aluguel numeric)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_atual public.contratos; v_contrato public.contratos;
  v_total int; v_duracao int; v_fim date; v_corte date;
begin
  if not (select private.tem_papel(array['admin'])) then raise exception 'Somente o administrador pode desfazer uma renovacao.'; end if;
  select * into v_atual from public.contratos where id = p_contrato_id for update;
  if not found then raise exception 'Contrato nao encontrado.'; end if;
  if v_atual.tipo not in ('aluguel','administracao') then raise exception 'Somente contratos de locacao podem ter a renovacao desfeita.'; end if;
  if coalesce(p_meses,0) < 1 then raise exception 'Informe quantos meses devem ser desfeitos.'; end if;
  if p_valor_aluguel is null or p_valor_aluguel <= 0 then raise exception 'Informe o valor do aluguel que valia antes da renovacao.'; end if;
  v_total := case when v_atual.vigencia_final is null then coalesce(v_atual.duracao_meses,0) else private.meses_contrato(v_atual.data_inicio, v_atual.vigencia_final) end;
  v_duracao := v_total - p_meses;
  if v_duracao < 1 then raise exception 'O contrato tem % meses no total: nao da para desfazer %.', v_total, p_meses; end if;

  v_fim := case
    when v_atual.vigencia_final is null or v_atual.vigencia_final = (v_atual.data_inicio + make_interval(months => v_total))::date
      then (v_atual.data_inicio + make_interval(months => v_duracao))::date
    else (v_atual.vigencia_final - make_interval(months => p_meses))::date
  end;

  if v_atual.tipo = 'administracao' then
    v_corte := (date_trunc('month', v_atual.data_inicio) + make_interval(months => v_duracao))::date;
    if exists (select 1 from public.pagamentos_mensais where contrato_id = p_contrato_id and mes_referencia >= v_corte and status = 'pago') then
      raise exception 'Ha meses da renovacao com pagamento ja recebido. Desfaca o recebimento antes.';
    end if;
    delete from public.pagamentos_mensais where contrato_id = p_contrato_id and mes_referencia >= v_corte and status <> 'pago';
  end if;

  update public.contratos set duracao_meses = v_duracao, vigencia_final = v_fim, valor_aluguel = p_valor_aluguel
  where id = p_contrato_id
  returning * into v_contrato;
  return to_jsonb(v_contrato);
end; $$;

create or replace function public.atualizar_contrato_com_pagamentos(p_id uuid,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_atual public.contratos; v_contrato public.contratos; v_inicio date := (p_payload->>'data_inicio')::date; v_duracao int := nullif(p_payload->>'duracao_meses','')::int;
  v_mes_inicio date := date_trunc('month',v_inicio)::date; v_mes_fim date; v_i int; v_mes date; v_valor numeric(12,2); v_bruto numeric(12,2);
  v_piso date := date_trunc('month',v_inicio)::date; v_mudou_valor boolean;
begin
  if not (select private.tem_papel(array['admin','corretor'])) then raise exception 'Sem permissao para alterar contratos.'; end if;
  select * into v_atual from public.contratos where id=p_id for update; if not found then raise exception 'Contrato nao encontrado.'; end if;
  if v_atual.tipo in ('aluguel','administracao') and (coalesce(v_duracao,0)<1 or v_duracao>240) then raise exception 'A duracao total do contrato deve estar entre 1 e 240 meses.'; end if;
  if v_atual.tipo='venda' and coalesce(nullif(p_payload->>'valor_comissao_fixo','')::numeric,0)<=0 and coalesce(nullif(p_payload->>'percentual_comissao','')::numeric,0)<=0 then raise exception 'Informe uma comissao de venda maior que zero.'; end if;
  v_mes_fim := case when v_duracao is null then v_mes_inicio else (v_mes_inicio+make_interval(months=>v_duracao))::date end;
  if (v_atual.tipo='administracao' and exists(select 1 from public.pagamentos_mensais where contrato_id=p_id and status='pago' and (mes_referencia<v_mes_inicio or mes_referencia>=v_mes_fim))) or (v_atual.tipo<>'administracao' and exists(select 1 from public.pagamentos_mensais where contrato_id=p_id and status='pago' and mes_referencia<>v_mes_inicio)) then raise exception 'Nao e possivel excluir meses que ja possuem pagamentos quitados.'; end if;
  update public.contratos c set pessoa_id=nullif(p_payload->>'pessoa_id','')::uuid,valor_aluguel=nullif(p_payload->>'valor_aluguel','')::numeric,percentual_administracao=case when c.tipo='administracao' then coalesce(nullif(p_payload->>'percentual_administracao','')::numeric,10) end,recebimento_aluguel=case when c.tipo='administracao' then coalesce(nullif(p_payload->>'recebimento_aluguel',''),'imobiliaria') end,dia_pagamento=nullif(p_payload->>'dia_pagamento','')::int,data_inicio=v_inicio,duracao_meses=v_duracao,vigencia_final=case when v_duracao is null then null else (v_inicio+make_interval(months=>v_duracao))::date end,periodo_visita_dias=nullif(p_payload->>'periodo_visita_dias','')::int,forma_comissao_venda=nullif(p_payload->>'forma_comissao_venda',''),percentual_comissao=nullif(p_payload->>'percentual_comissao','')::numeric,valor_comissao_fixo=nullif(p_payload->>'valor_comissao_fixo','')::numeric,valor_venda=nullif(p_payload->>'valor_venda','')::numeric,status=coalesce(nullif(p_payload->>'status',''),c.status),observacoes=nullif(p_payload->>'observacoes','') where id=p_id returning * into v_contrato;
  if v_contrato.tipo='administracao' then
    -- Contrato antigo, cadastrado com as mensalidades a partir de certo mes: nao cria as anteriores.
    if v_inicio=v_atual.data_inicio then select coalesce(min(mes_referencia),v_mes_inicio) into v_piso from public.pagamentos_mensais where contrato_id=p_id; end if;
    -- So troca o valor das mensalidades pendentes quando o aluguel ou a comissao foram alterados.
    v_mudou_valor:=v_contrato.valor_aluguel is distinct from v_atual.valor_aluguel or v_contrato.percentual_administracao is distinct from v_atual.percentual_administracao;
    v_bruto:=coalesce(v_contrato.valor_aluguel,0); v_valor:=round(v_bruto*coalesce(v_contrato.percentual_administracao,10)/100,2);
    delete from public.pagamentos_mensais where contrato_id=p_id and status<>'pago' and (mes_referencia<v_mes_inicio or mes_referencia>=v_mes_fim);
    for v_i in 0..v_duracao-1 loop v_mes:=(v_mes_inicio+make_interval(months=>v_i))::date;
      continue when v_mes<v_piso;
      insert into public.pagamentos_mensais (contrato_id,mes_referencia,valor_bruto,valor,data_vencimento,status) values (p_id,v_mes,v_bruto,v_valor,private.data_vencimento_mes(v_mes,v_contrato.dia_pagamento),'pendente') on conflict (contrato_id,mes_referencia) do update set valor_bruto=case when v_mudou_valor then excluded.valor_bruto else public.pagamentos_mensais.valor_bruto end,valor=case when v_mudou_valor then excluded.valor else public.pagamentos_mensais.valor end,data_vencimento=excluded.data_vencimento where public.pagamentos_mensais.status<>'pago';
    end loop;
  else
    v_mes:=v_mes_inicio; v_valor:=case when v_contrato.tipo='aluguel' then coalesce(v_contrato.valor_aluguel,0) when v_contrato.forma_comissao_venda='fixo' then coalesce(v_contrato.valor_comissao_fixo,0) else round(coalesce(v_contrato.valor_venda,0)*coalesce(v_contrato.percentual_comissao,0)/100,2) end; v_bruto:=case when v_contrato.tipo='venda' then coalesce(v_contrato.valor_venda,0) else v_valor end;
    delete from public.pagamentos_mensais where contrato_id=p_id and status<>'pago' and mes_referencia<>v_mes;
    insert into public.pagamentos_mensais (contrato_id,mes_referencia,valor_bruto,valor,data_vencimento,status) values (p_id,v_mes,v_bruto,v_valor,case when v_contrato.tipo='venda' then v_inicio else private.data_vencimento_mes(v_mes,v_contrato.dia_pagamento) end,'pendente') on conflict (contrato_id,mes_referencia) do update set valor_bruto=excluded.valor_bruto,valor=excluded.valor,data_vencimento=excluded.data_vencimento where public.pagamentos_mensais.status<>'pago';
  end if;
  return to_jsonb(v_contrato);
end; $$;

notify pgrst, 'reload schema';

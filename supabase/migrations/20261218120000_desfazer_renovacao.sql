-- Desfaz uma renovacao feita a mais: volta o fim da vigencia, o aluguel e, na
-- administracao, apaga as mensalidades pendentes dos meses que deixaram de existir.
-- Meses com pagamento recebido nunca sao apagados: nesse caso a funcao recusa.

create or replace function public.desfazer_renovacao(p_contrato_id uuid, p_meses int, p_valor_aluguel numeric)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_atual public.contratos; v_contrato public.contratos;
  v_duracao int; v_fim date; v_corte date;
begin
  if not (select private.tem_papel(array['admin'])) then raise exception 'Somente o administrador pode desfazer uma renovacao.'; end if;
  select * into v_atual from public.contratos where id = p_contrato_id for update;
  if not found then raise exception 'Contrato nao encontrado.'; end if;
  if v_atual.tipo not in ('aluguel','administracao') then raise exception 'Somente contratos de locacao podem ter a renovacao desfeita.'; end if;
  if coalesce(p_meses,0) < 1 then raise exception 'Informe quantos meses devem ser desfeitos.'; end if;
  if p_valor_aluguel is null or p_valor_aluguel <= 0 then raise exception 'Informe o valor do aluguel que valia antes da renovacao.'; end if;
  v_duracao := coalesce(v_atual.duracao_meses,0) - p_meses;
  if v_duracao < 1 then raise exception 'O contrato tem % meses no total: nao da para desfazer %.', coalesce(v_atual.duracao_meses,0), p_meses; end if;

  v_fim := case
    when v_atual.vigencia_final is null or v_atual.vigencia_final = (v_atual.data_inicio + make_interval(months => v_atual.duracao_meses))::date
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

revoke execute on function public.desfazer_renovacao(uuid, int, numeric) from public, anon;
grant execute on function public.desfazer_renovacao(uuid, int, numeric) to authenticated;

notify pgrst, 'reload schema';

-- Troca um contrato entre aluguel e administração (e o tipo de operação do imóvel),
-- refazendo os pagamentos no formato do novo tipo:
--   aluguel       -> um pagamento único (taxa) no mês de início;
--   administração -> um pagamento por mês, com a comissão da administradora.
-- Só é permitido enquanto não houver pagamento quitado nem boleto emitido no Asaas.
create or replace function public.mudar_tipo_contrato(p_contrato_id uuid, p_tipo text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_c public.contratos;
  v_taxa numeric;
begin
  if not (select private.tem_papel(array['admin','corretor'])) then
    raise exception 'Sem permissao para alterar contratos.';
  end if;
  if p_tipo not in ('aluguel', 'administracao') then
    raise exception 'Tipo invalido: use aluguel ou administracao.';
  end if;

  select * into v_c from public.contratos where id = p_contrato_id for update;
  if not found then raise exception 'Contrato nao encontrado.'; end if;
  if v_c.tipo not in ('aluguel', 'administracao') then
    raise exception 'Contrato de venda nao pode ser trocado para locacao.';
  end if;
  if v_c.tipo = p_tipo then
    update public.imoveis set tipo_operacao = p_tipo where id = v_c.imovel_id and tipo_operacao is distinct from p_tipo;
    return to_jsonb(v_c);
  end if;

  if exists (select 1 from public.pagamentos_mensais where contrato_id = p_contrato_id and status = 'pago') then
    raise exception 'Este contrato ja tem pagamento quitado; o tipo nao pode ser trocado automaticamente.';
  end if;
  if exists (select 1 from public.pagamentos_mensais where contrato_id = p_contrato_id and asaas_charge_id is not null) then
    raise exception 'Este contrato ja tem boleto emitido no Asaas. Cancele os boletos antes de trocar o tipo.';
  end if;

  select coalesce(p.taxa_administracao, 10) into v_taxa
  from public.imoveis i left join public.proprietarios p on p.id = i.proprietario_id
  where i.id = v_c.imovel_id;

  update public.contratos c set
    tipo = p_tipo,
    percentual_administracao = case when p_tipo = 'administracao' then coalesce(c.percentual_administracao, v_taxa, 10) end,
    recebimento_aluguel = case when p_tipo = 'administracao' then coalesce(c.recebimento_aluguel, 'imobiliaria') end
  where c.id = p_contrato_id
  returning * into v_c;

  update public.imoveis set tipo_operacao = p_tipo where id = v_c.imovel_id and tipo_operacao is distinct from p_tipo;

  -- Refaz os pagamentos com as mesmas datas e valores, agora no formato do novo tipo.
  perform public.atualizar_contrato_com_pagamentos(p_contrato_id, to_jsonb(v_c));

  select * into v_c from public.contratos where id = p_contrato_id;
  return to_jsonb(v_c);
end;
$$;

revoke execute on function public.mudar_tipo_contrato(uuid, text) from public, anon;
grant execute on function public.mudar_tipo_contrato(uuid, text) to authenticated;

notify pgrst, 'reload schema';

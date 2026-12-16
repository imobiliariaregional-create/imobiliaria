-- Opcao "nao renovar" no contrato: o contrato some do aviso "Contratos a vencer"
-- do painel. Vencido, continua aparecendo, marcado como "nao renovar", para lembrar
-- de encerrar e fazer a vistoria de saida.

alter table public.contratos add column if not exists nao_renovar boolean not null default false;

create or replace function public.definir_nao_renovar(p_contrato_id uuid, p_nao_renovar boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not (select private.tem_papel(array['admin','corretor'])) then
    raise exception 'Sem permissao para alterar contratos.';
  end if;
  update public.contratos set nao_renovar = p_nao_renovar where id = p_contrato_id;
  if not found then raise exception 'Contrato nao encontrado.'; end if;
end; $$;

revoke execute on function public.definir_nao_renovar(uuid, boolean) from public, anon;
grant execute on function public.definir_nao_renovar(uuid, boolean) to authenticated;

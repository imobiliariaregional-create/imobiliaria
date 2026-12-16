-- Endereco de clientes e proprietarios dividido em campos (como no imovel).
-- A coluna "endereco" continua existindo com o texto montado (Rua, numero, bairro,
-- cidade/UF, CEP), que e o que os contratos usam.

alter table public.pessoas
  add column if not exists endereco_cep text,
  add column if not exists endereco_rua text,
  add column if not exists endereco_numero text,
  add column if not exists endereco_complemento text,
  add column if not exists endereco_bairro text,
  add column if not exists endereco_cidade text,
  add column if not exists endereco_uf text;

alter table public.proprietarios
  add column if not exists endereco_cep text,
  add column if not exists endereco_rua text,
  add column if not exists endereco_numero text,
  add column if not exists endereco_complemento text,
  add column if not exists endereco_bairro text,
  add column if not exists endereco_cidade text,
  add column if not exists endereco_uf text;

notify pgrst, 'reload schema';

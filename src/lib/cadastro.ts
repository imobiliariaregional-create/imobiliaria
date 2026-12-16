import { formatCEP } from "@/lib/forms";
import type { Pessoa, Proprietario } from "@/lib/types";

/** Endereço em campos, igual nos clientes e proprietários. */
export interface EnderecoPartes {
  endereco_cep: string | null;
  endereco_rua: string | null;
  endereco_numero: string | null;
  endereco_complemento: string | null;
  endereco_bairro: string | null;
  endereco_cidade: string | null;
  endereco_uf: string | null;
}

export const CAMPOS_ENDERECO = [
  "endereco_cep", "endereco_rua", "endereco_numero", "endereco_complemento", "endereco_bairro", "endereco_cidade", "endereco_uf",
] as const;

/** Texto do endereço usado nos contratos: "RUA X, 12, SALA 3, BAIRRO, CIDADE/UF, CEP 00000-000". */
export function montarEndereco(e: Partial<EnderecoPartes>): string {
  return [
    [e.endereco_rua, e.endereco_numero].filter(Boolean).join(", "),
    e.endereco_complemento,
    e.endereco_bairro,
    [e.endereco_cidade, e.endereco_uf].filter(Boolean).join("/"),
    e.endereco_cep ? `CEP ${formatCEP(e.endereco_cep)}` : null,
  ].filter(Boolean).join(", ");
}

type Cadastro = Partial<Pessoa & Proprietario>;

const vazio = (v: unknown) => v === null || v === undefined || String(v).trim() === "";

/** Campos obrigatórios que faltam no cadastro (pessoa física ou jurídica). */
export function camposFaltando(c: Cadastro, opcoes: { incluirRecebimento?: boolean } = {}): string[] {
  const juridica = c.tipo_pessoa === "juridica";
  const faltando: string[] = [];
  const exigir = (valor: unknown, rotulo: string) => { if (vazio(valor)) faltando.push(rotulo); };
  exigir(c.nome, juridica ? "razão social" : "nome");
  exigir(c.cpf_cnpj, juridica ? "CNPJ" : "CPF");
  if (juridica) {
    exigir(c.representante_nome, "nome do representante");
    exigir(c.representante_cpf, "CPF do representante");
    exigir(c.representante_rg, "RG do representante");
  } else {
    exigir(c.rg, "RG");
    exigir(c.nacionalidade, "nacionalidade");
    exigir(c.estado_civil, "estado civil");
    exigir(c.profissao, "profissão");
  }
  exigir(c.telefone, "telefone");
  exigir(c.email, "e-mail");
  if (["endereco_cep", "endereco_rua", "endereco_numero", "endereco_bairro", "endereco_cidade", "endereco_uf"].some((k) => vazio(c[k as keyof Cadastro]))) {
    faltando.push("endereço completo");
  }
  if (opcoes.incluirRecebimento && vazio(c.chave_pix) && (vazio(c.banco) || vazio(c.agencia) || vazio(c.conta))) {
    faltando.push("PIX ou conta bancária");
  }
  return faltando;
}

export interface ItemIncompleto {
  id: string;
  nome: string;
  tipo: "cliente" | "proprietario";
  papel: string; // ex.: "LOCATÁRIO(A)"
  faltando: string[];
}

export function linkCadastro(item: Pick<ItemIncompleto, "id" | "tipo">) {
  return item.tipo === "cliente" ? `/pessoas/${item.id}` : `/proprietarios/${item.id}`;
}

/** Erro dos geradores de documento quando alguma parte está com cadastro incompleto. */
export class CadastroIncompletoError extends Error {
  constructor(public itens: ItemIncompleto[]) {
    super(`Complete o cadastro antes de gerar o documento: ${itens.map((i) => `${i.nome} (${i.papel}) sem ${i.faltando.join(", ")}`).join("; ")}.`);
    this.name = "CadastroIncompletoError";
  }
}

/** Para o documento se alguma parte estiver com dado pessoal faltando. */
export function exigirCadastrosCompletos(partes: { registro: Cadastro | null | undefined; tipo: ItemIncompleto["tipo"]; papel: string }[]) {
  const itens: ItemIncompleto[] = [];
  for (const { registro, tipo, papel } of partes) {
    if (!registro?.id) continue;
    const faltando = camposFaltando(registro);
    if (faltando.length > 0) itens.push({ id: registro.id, nome: registro.nome ?? "", tipo, papel, faltando });
  }
  if (itens.length > 0) throw new CadastroIncompletoError(itens);
}

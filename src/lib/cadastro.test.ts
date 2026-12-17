import { describe, expect, it } from "vitest";
import { camposFaltando, CadastroIncompletoError, exigirCadastrosCompletos, montarEndereco } from "@/lib/cadastro";

const endereco = {
  endereco_cep: "68523000", endereco_rua: "AV PARÁ", endereco_numero: "398", endereco_complemento: "SALA 03",
  endereco_bairro: "CENTRO", endereco_cidade: "CURIONÓPOLIS", endereco_uf: "PA",
};
const fisica = {
  id: "p1", nome: "FULANO", tipo_pessoa: "fisica" as const, cpf_cnpj: "123", rg: "1", nacionalidade: "BRASILEIRO(A)",
  estado_civil: "SOLTEIRO(A)" as const, profissao: "PROFESSOR", telefone: "94999999999", email: "a@b.com", ...endereco,
};

describe("cadastro completo", () => {
  it("monta o endereço em uma linha para os contratos", () => {
    expect(montarEndereco(endereco)).toBe("AV PARÁ, 398, SALA 03, CENTRO, CURIONÓPOLIS/PA, CEP 68523-000");
  });
  it("pessoa física completa não tem pendência", () => {
    expect(camposFaltando(fisica)).toEqual([]);
  });
  it("aponta o que falta, inclusive endereço pela metade", () => {
    expect(camposFaltando({ ...fisica, rg: null, email: "", endereco_numero: null })).toEqual(["RG", "e-mail", "endereço completo"]);
  });
  it("empresa exige representante e não exige RG/qualificação da empresa", () => {
    const empresa = { id: "e1", nome: "EMPRESA", tipo_pessoa: "juridica" as const, cpf_cnpj: "1", telefone: "1", email: "x@y.com", ...endereco };
    expect(camposFaltando(empresa)).toEqual(["nome do representante", "CPF do representante", "RG do representante"]);
  });
  it("recebimento do proprietário só conta no alerta", () => {
    expect(camposFaltando(fisica, { incluirRecebimento: true })).toEqual(["PIX ou conta bancária"]);
    expect(camposFaltando({ ...fisica, chave_pix: "x" }, { incluirRecebimento: true })).toEqual([]);
  });
  it("bloqueia o documento listando quem está incompleto", () => {
    expect(() => exigirCadastrosCompletos([{ registro: { ...fisica, endereco_rua: "" }, tipo: "cliente", papel: "LOCATÁRIO(A)" }]))
      .toThrow(CadastroIncompletoError);
    expect(() => exigirCadastrosCompletos([{ registro: fisica, tipo: "cliente", papel: "LOCATÁRIO(A)" }])).not.toThrow();
  });
});

describe("camposFaltandoImovel", () => {
  it("exige endereço completo do imóvel para os documentos", async () => {
    const { camposFaltandoImovel, exigirCadastrosCompletos } = await import("@/lib/cadastro");
    const imovel = { id: "i1", rua: "AV TUCUPI", numero: "72", bairro: "CENTRO", cidade: "CURIONÓPOLIS", uf: "PA", cep: "68523-000" };
    expect(camposFaltandoImovel(imovel)).toEqual([]);
    expect(camposFaltandoImovel({ ...imovel, bairro: "", cep: null as unknown as string })).toEqual(["bairro", "CEP"]);
    expect(() => exigirCadastrosCompletos([{ registro: { ...imovel, numero: "" }, tipo: "imovel", papel: "IMÓVEL" }])).toThrow(/número/);
  });
});

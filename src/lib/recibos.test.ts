import { describe, expect, it } from "vitest";
import { montarReciboHtml, montarRecibosHtml, MARCADOR_QUEBRA_PAGINA, mesPorExtenso } from "@/lib/recibos";
import type { DadosAdministradora } from "@/lib/administradora";
import type { Contrato, PagamentoMensal, Pessoa, Proprietario } from "@/lib/types";

const adm = { adm_razao_social: "IMOBILIARIA REGIONAL LTDA", adm_cnpj: "11.878.450/0001-06" } as DadosAdministradora;
const contrato = {
  id: "c1", tipo: "administracao", numero_contrato: "CTR-0001/2026",
  imoveis: { rua: "AV TUCUPI", numero: "72", bairro: "CENTRO", complemento: "SALA 22", cidade: "CURIONÓPOLIS", uf: "PA" },
} as unknown as Contrato;
const pag = (mes: string, valor: number, acrescimo = 0) => ({
  id: mes, contrato_id: "c1", mes_referencia: `${mes}-01`, valor_bruto: valor, data_vencimento: `${mes}-10`,
  data_pagamento: `${mes}-09`, asaas_acrescimo_cobrado: acrescimo, status: "pago",
}) as unknown as PagamentoMensal;
const locatario = { nome: "CHAI KANG CHUANG", cpf_cnpj: "099.423.098-29" } as Pessoa;
const locador = { nome: "CLODOMIR JUNIOR", cpf_cnpj: "355.673.412-53" } as Proprietario;

describe("recibos", () => {
  it("soma os meses (com acréscimo) e lista em ordem", () => {
    const html = montarReciboHtml({ contrato, pagamentos: [pag("2026-11", 700), pag("2026-10", 700, 14)], locatario, locador }, adm, "2026-12-16");
    expect(html.replace(/\u00a0/g, " ")).toContain("R$ 1.414,00");
    expect(html).toContain("dos meses de outubro/2026 e novembro/2026");
    expect(html).toContain("por conta e ordem do(a) <b>LOCADOR(A)</b> <b>CLODOMIR JUNIOR</b>");
    expect(html.indexOf("outubro/2026</span>")).toBeLessThan(html.indexOf("novembro/2026</span>"));
  });
  it("separa vários recibos com quebra de página", () => {
    const um = { contrato, pagamentos: [pag("2026-11", 700)], locatario, locador };
    expect(montarRecibosHtml([um, um], adm).split(MARCADOR_QUEBRA_PAGINA)).toHaveLength(2);
    expect(mesPorExtenso("2026-03-01")).toBe("março/2026");
  });
});


import { describe, expect, it } from "vitest";
import { montarRelatorioPrestacaoHtml } from "@/lib/prestacaoContas";
import type { PagamentoMensal, Proprietario } from "@/lib/types";

const contratos = { imoveis: { rua: "AV TUCUPI", numero: "72" }, pessoas: { nome: "INQUILINO" } };
const pag = (mes: string, extra: Partial<PagamentoMensal>) => ({
  id: mes, contrato_id: "c1", mes_referencia: `${mes}-01`, valor_bruto: 1000, valor: 100, data_vencimento: `${mes}-10`,
  data_pagamento: null, status: "pendente", valor_repassado: null, data_repasse: null, asaas_acrescimo_repassado: 0, contratos, ...extra,
}) as unknown as PagamentoMensal;

describe("relatório de prestação de contas", () => {
  it("soma só o recebido no líquido e mostra o saldo a repassar", () => {
    const html = montarRelatorioPrestacaoHtml({
      proprietario: { nome: "DONO", cpf_cnpj: "1" } as Proprietario,
      pagamentos: [
        pag("2026-11", { status: "pago", data_pagamento: "2026-11-09", valor_repassado: 900, data_repasse: "2026-11-12" }),
        pag("2026-12", { status: "pago", data_pagamento: "2026-12-12", asaas_acrescimo_repassado: 20 }),
        pag("2027-01", {}),
      ],
      de: "2026-11-01", ate: "2027-01-31", administradora: { adm_razao_social: "IMOB", adm_cnpj: "2" } as never, hoje: "2026-12-16",
    }).replace(/ /g, " ");
    expect(html).toContain("Período: 01/11/2026 a 31/01/2027");
    expect(html).toContain("R$ 3.000,00"); // aluguéis do período
    expect(html).toContain("R$ 2.020,00"); // recebido com juros
    expect(html).toContain("R$ 1.820,00"); // líquido do proprietário
    expect(html).toContain("<b>R$ 920,00</b>"); // saldo a repassar
    expect(html).toContain("em aberto");
  });
});

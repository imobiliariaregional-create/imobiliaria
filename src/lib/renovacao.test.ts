import { describe, expect, it } from "vitest";
import { aluguelAntesDaRenovacao, duracaoTotal, pareceJaRenovado } from "./renovacao";

describe("renovação", () => {
  it("avisa quando o contrato vai muito além de hoje", () => {
    expect(pareceJaRenovado("2028-01-01", "2026-12-18")).toBe(true);
    expect(pareceJaRenovado("2027-01-01", "2026-12-18")).toBe(false);
    expect(pareceJaRenovado("2026-10-01", "2026-12-18")).toBe(false);
    expect(pareceJaRenovado(null, "2026-12-18")).toBe(false);
  });

  it("calcula a duração pelas datas, mesmo com a duração errada no cadastro", () => {
    expect(duracaoTotal({ data_inicio: "2023-01-01", vigencia_final: "2028-01-01", duracao_meses: 12 })).toBe(60);
    expect(duracaoTotal({ data_inicio: "2023-01-01", vigencia_final: "2027-01-01", duracao_meses: null })).toBe(48);
    expect(duracaoTotal({ data_inicio: "2026-01-01", vigencia_final: "2026-12-31", duracao_meses: 12 })).toBe(12);
    expect(duracaoTotal({ data_inicio: "2026-10-31", vigencia_final: "2027-02-28", duracao_meses: 4 })).toBe(4);
    expect(duracaoTotal({ data_inicio: "2026-01-01", vigencia_final: null, duracao_meses: 12 })).toBe(12);
    expect(duracaoTotal(undefined)).toBeNull();
  });

  it("acha o aluguel que valia antes, na administração", () => {
    const contrato = { tipo: "administracao" as const, data_inicio: "2026-01-01", duracao_meses: 36, vigencia_final: "2029-01-01" };
    const pagamentos = [
      { mes_referencia: "2026-12-01", valor_bruto: 1500 },
      { mes_referencia: "2027-12-01", valor_bruto: 1593.89 },
      { mes_referencia: "2028-12-01", valor_bruto: 1693.66 },
    ];
    expect(aluguelAntesDaRenovacao(contrato, pagamentos, 12)).toBe(1593.89);
    expect(aluguelAntesDaRenovacao(contrato, pagamentos, 24)).toBe(1500);
    expect(aluguelAntesDaRenovacao(contrato, pagamentos, 36)).toBeNull();
    expect(aluguelAntesDaRenovacao({ ...contrato, tipo: "aluguel" }, pagamentos, 12)).toBeNull();
  });
});

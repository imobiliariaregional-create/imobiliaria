import { describe, expect, it } from "vitest";
import { calcularReajusteIgpm, linkCalculadoraIgpm, placeholdersReajuste, type PontoIgpm } from "@/lib/igpm";

// Série real do Banco Central (set/2025 a nov/2026).
const serie: PontoIgpm[] = [
  ["09/2025", "0.42"], ["10/2025", "-0.36"], ["11/2025", "0.27"], ["12/2025", "-0.01"], ["01/2026", "0.41"],
  ["02/2026", "-0.73"], ["03/2026", "0.52"], ["04/2026", "2.73"], ["05/2026", "0.84"], ["06/2026", "-0.50"],
  ["07/2026", "-1.16"], ["08/2026", "-0.22"], ["09/2026", "1.57"], ["10/2026", "1.47"], ["11/2026", "1.24"],
].map(([m, valor]) => ({ data: `01/${m}`, valor }));

describe("reajuste pelo IGP-M", () => {
  it("acumula os 12 meses anteriores ao início da prorrogação", () => {
    const r = calcularReajusteIgpm(serie, "2026-10-10", 700);
    expect(r.periodo).toBe("outubro/2025 a setembro/2026");
    const esperado = [-0.36, 0.27, -0.01, 0.41, -0.73, 0.52, 2.73, 0.84, -0.5, -1.16, -0.22, 1.57].reduce((f, v) => f * (1 + v / 100), 1);
    expect(r.acumulado).toBeCloseTo((esperado - 1) * 100, 2);
    expect(r.valorReajustado).toBeCloseTo(700 * esperado, 2);
    expect(placeholdersReajuste(r).texto_reajuste_igpm).toContain("passando a ser de");
  });
  it("usa os últimos 12 meses publicados quando o mês anterior ao reajuste ainda não saiu", () => {
    // Reajuste em janeiro/2027: o IGP-M de dezembro/2026 ainda não existe na série.
    const r = calcularReajusteIgpm(serie, "2027-01-10", 700);
    expect(r.periodo).toBe("dezembro/2025 a novembro/2026");
    expect(r.meses).toHaveLength(12);
  });
  it("confere com a Calculadora do Cidadão e mostra fonte, meses, fator e link", () => {
    // Série 28655 (todas as casas). Resultado oficial de 12/2025 a 11/2026: fator 1,0625941.
    const r = { ...calcularReajusteIgpm(serie, "2027-01-10", 1500), fator: 1.0625941, valorReajustado: 1593.89 };
    const link = linkCalculadoraIgpm(r);
    expect(link).toBe("https://www3.bcb.gov.br/CALCIDADAO/publico/corrigirPorIndice.do?method=corrigirPorIndice&aba=1&selIndice=28655IGP-M&dataInicial=12/2025&dataFinal=11/2026&valorCorrecao=1500,00");
    const texto = placeholdersReajuste(r).texto_reajuste_igpm;
    expect(texto).toContain("12/2025: -0,01%");
    expect(texto).toContain("11/2026: 1,24%");
    expect(texto).toContain("1,0625941");
    expect(texto).toContain("série 28655");
    expect(texto).toContain(link.replace(/&/g, "&amp;"));
  });
  it("não reduz o aluguel quando o acumulado é negativo", () => {
    const negativa = serie.map((p) => ({ ...p, valor: "-0.5" }));
    const r = calcularReajusteIgpm(negativa, "2026-10-10", 700);
    expect(r.valorReajustado).toBe(700);
    expect(placeholdersReajuste(r).texto_reajuste_igpm).toContain("sem redução");
  });
  it("avisa quando faltam meses publicados", () => {
    expect(() => calcularReajusteIgpm(serie, "2026-03-10", 700)).toThrow(/não devolveu 12 meses/);
  });
});

describe("buscarSerieIgpm", () => {
  it("para renovação no futuro, busca até hoje (últimos meses publicados)", async () => {
    const chamadas: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (url: string) => { chamadas.push(String(url)); return { ok: true, json: async () => [] }; }) as unknown as typeof fetch;
    try {
      const { buscarSerieIgpm } = await import("@/lib/igpm");
      await buscarSerieIgpm("2027-06-15", new Date(2026, 11, 18));
      expect(chamadas[0]).toContain("dataInicial=01/06/2025");
      expect(chamadas[0]).toContain("dataFinal=18/12/2026");
      await buscarSerieIgpm("2026-10-05", new Date(2026, 11, 18));
      expect(chamadas[1]).toContain("dataInicial=01/04/2025");
      expect(chamadas[1]).toContain("dataFinal=31/10/2026");
    } finally {
      globalThis.fetch = original;
    }
  });
});

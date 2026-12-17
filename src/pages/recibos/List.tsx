import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { PageHeader, Card, Input, Button, EmptyState, LoadingState, ErrorState } from "@/components/ui";
import { formatBRL, formatDate, todayISO } from "@/lib/format";
import { normalizeSearch } from "@/lib/forms";
import { enderecoImovel } from "@/lib/imovelLabel";
import { buscarDadosAdministradora } from "@/lib/administradora";
import { gerarPdfDocumento, gerarWordDocumento, type FormatoDownload } from "@/lib/documentosModelo";
import { downloadBlob } from "@/lib/exportContrato";
import { mesPorExtenso, montarRecibosHtml, valorPagoNoMes, type DadosRecibo } from "@/lib/recibos";
import type { Contrato, PagamentoMensal, Proprietario } from "@/lib/types";
import { useEstadoSalvo } from "@/lib/estadoSalvo";

interface GrupoContrato {
  contrato: Contrato;
  pagamentos: PagamentoMensal[];
}

/**
 * Recibos de aluguel: escolhe meses já pagos de um ou mais contratos e gera um PDF
 * com papel timbrado, um recibo por contrato (cada um numa página).
 */
export function RecibosListPage() {
  const [pagamentos, setPagamentos] = useState<PagamentoMensal[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [busca, setBusca] = useEstadoSalvo("recibos:busca", "");
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());
  const [gerando, setGerando] = useState(false);

  useEffect(() => {
    (async () => {
      const { data, error } = await supabase
        .from("pagamentos_mensais")
        .select("*, contratos(*, imoveis(*), pessoas(*))")
        .eq("status", "pago")
        .order("mes_referencia", { ascending: false });
      if (error) setErro(error.message);
      else setPagamentos(((data ?? []) as PagamentoMensal[]).filter((p) => p.contratos && p.contratos.tipo !== "venda"));
      setCarregando(false);
    })();
  }, []);

  const grupos = useMemo<GrupoContrato[]>(() => {
    const termo = normalizeSearch(busca);
    const porContrato = new Map<string, GrupoContrato>();
    for (const p of pagamentos) {
      const contrato = p.contratos!;
      const texto = normalizeSearch([contrato.numero_contrato, contrato.pessoas?.nome, contrato.imoveis ? enderecoImovel(contrato.imoveis) : ""].join(" "));
      if (termo && !texto.includes(termo)) continue;
      const grupo = porContrato.get(contrato.id) ?? { contrato, pagamentos: [] };
      grupo.pagamentos.push(p);
      porContrato.set(contrato.id, grupo);
    }
    return [...porContrato.values()].sort((a, b) => (a.contrato.pessoas?.nome ?? "").localeCompare(b.contrato.pessoas?.nome ?? ""));
  }, [pagamentos, busca]);

  const escolhidos = pagamentos.filter((p) => selecionados.has(p.id));
  const totalEscolhido = escolhidos.reduce((s, p) => s + valorPagoNoMes(p), 0);
  const contratosEscolhidos = new Set(escolhidos.map((p) => p.contrato_id)).size;

  function alternar(id: string) {
    setSelecionados((atual) => {
      const novo = new Set(atual);
      if (novo.has(id)) novo.delete(id); else novo.add(id);
      return novo;
    });
  }

  function alternarGrupo(grupo: GrupoContrato) {
    const todos = grupo.pagamentos.every((p) => selecionados.has(p.id));
    setSelecionados((atual) => {
      const novo = new Set(atual);
      for (const p of grupo.pagamentos) {
        if (todos) novo.delete(p.id); else novo.add(p.id);
      }
      return novo;
    });
  }

  async function gerar(formato: FormatoDownload) {
    setGerando(true);
    setErro(null);
    try {
      const administradora = await buscarDadosAdministradora();
      if (!administradora?.adm_razao_social || !administradora.adm_cnpj) {
        throw new Error("Preencha a razão social e o CNPJ em Modelos de Contrato → Dados da imobiliária antes de gerar recibos.");
      }

      const porContrato = new Map<string, PagamentoMensal[]>();
      for (const p of escolhidos) porContrato.set(p.contrato_id, [...(porContrato.get(p.contrato_id) ?? []), p]);

      const idsProprietarios = [...new Set(escolhidos.map((p) => p.contratos?.imoveis?.proprietario_id).filter((id): id is string => Boolean(id)))];
      const { data: proprietarios, error } = await supabase.from("proprietarios").select("*").in("id", idsProprietarios);
      if (error) throw new Error(error.message);
      const proprietarioPorId = new Map(((proprietarios ?? []) as Proprietario[]).map((p) => [p.id, p]));

      const recibos: DadosRecibo[] = [...porContrato.values()].map((lista) => {
        const contrato = lista[0].contratos!;
        return {
          contrato,
          pagamentos: lista,
          locatario: contrato.pessoas ?? null,
          locador: contrato.imoveis?.proprietario_id ? proprietarioPorId.get(contrato.imoveis.proprietario_id) ?? null : null,
        };
      });
      recibos.sort((a, b) => (a.locatario?.nome ?? "").localeCompare(b.locatario?.nome ?? ""));

      const html = montarRecibosHtml(recibos, administradora);
      const blob = formato === "docx" ? await gerarWordDocumento(html) : await gerarPdfDocumento(html);
      const nome = recibos.length === 1
        ? `RECIBO - ${recibos[0].locatario?.nome ?? "ALUGUEL"} - ${todayISO()}.${formato}`
        : `RECIBOS DE ALUGUEL - ${todayISO()}.${formato}`;
      downloadBlob(blob, nome);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao gerar os recibos.");
    } finally {
      setGerando(false);
    }
  }

  return (
    <div>
      <PageHeader title="Recibos de aluguel" />
      <Card className="mb-5 p-5">
        <p className="text-sm text-slate-600">
          Marque os meses já pagos que devem entrar no recibo. Sai um recibo por contrato, listando os meses marcados e o total,
          em nome da imobiliária por conta e ordem do locador. Vários contratos saem no mesmo PDF, um recibo por página.
        </p>
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <Input placeholder="Buscar por inquilino, imóvel ou nº do contrato" value={busca} onChange={(e) => setBusca(e.target.value)} className="sm:max-w-md" />
          <div className="flex flex-1 flex-wrap items-center justify-end gap-3">
            {selecionados.size > 0 && (
              <>
                <span className="text-sm text-slate-600">
                  {selecionados.size} {selecionados.size === 1 ? "mês" : "meses"} · {contratosEscolhidos} {contratosEscolhidos === 1 ? "recibo" : "recibos"} · {formatBRL(totalEscolhido)}
                </span>
                <Button variant="secondary" onClick={() => setSelecionados(new Set())}>Limpar</Button>
              </>
            )}
            <Button variant="secondary" onClick={() => gerar("docx")} disabled={gerando || selecionados.size === 0}>{gerando ? "Gerando..." : "Gerar em Word"}</Button>
            <Button onClick={() => gerar("pdf")} disabled={gerando || selecionados.size === 0}>{gerando ? "Gerando..." : "Gerar recibo (PDF)"}</Button>
          </div>
        </div>
      </Card>

      {erro && <div className="mb-5"><ErrorState message={erro} /></div>}
      {carregando ? <LoadingState /> : grupos.length === 0 ? (
        <EmptyState message={busca ? "Nenhum pagamento encontrado para essa busca." : "Nenhum aluguel marcado como pago ainda."} />
      ) : (
        <div className="space-y-4">
          {grupos.map((grupo) => {
            const { contrato } = grupo;
            const todos = grupo.pagamentos.every((p) => selecionados.has(p.id));
            return (
              <Card key={contrato.id} className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-900">{contrato.pessoas?.nome ?? "Sem inquilino"}</p>
                    <p className="text-sm text-slate-500">
                      {contrato.numero_contrato ?? "Sem número"} · {contrato.imoveis ? enderecoImovel(contrato.imoveis) : "Sem imóvel"}
                    </p>
                  </div>
                  <Button variant="secondary" onClick={() => alternarGrupo(grupo)}>{todos ? "Desmarcar todos" : "Marcar todos"}</Button>
                </div>
                <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {grupo.pagamentos.map((p) => (
                    <label key={p.id} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-sm ${selecionados.has(p.id) ? "border-brand-600 bg-brand-50" : "border-slate-200"}`}>
                      <input type="checkbox" checked={selecionados.has(p.id)} onChange={() => alternar(p.id)} />
                      <span className="flex-1">
                        <span className="font-medium capitalize text-slate-800">{mesPorExtenso(p.mes_referencia)}</span>
                        <span className="block text-xs text-slate-500">pago em {formatDate(p.data_pagamento)} · {formatBRL(valorPagoNoMes(p))}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

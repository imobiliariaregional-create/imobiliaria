import { FormEvent, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { supabase } from "@/lib/supabase";
import { PageHeader, Card, Button, Field, Select, Input, Badge, Textarea, LoadingState, ErrorState } from "@/components/ui";
import { Modal } from "@/components/Modal";
import { ContratoForm, type ContratoPayload } from "@/components/ContratoForm";
import { formatBRL, formatDate, formatMonth, todayISO, addDaysISO, addMonthsISO, diffDiasISO } from "@/lib/format";
import { enderecoImovel, mapaContratosAtivosPorImovel } from "@/lib/imovelLabel";
import type { AditivoContratual, Contrato, Imovel, Pessoa, PagamentoMensal, LaudoVistoria, NotaFiscal, TipoAditivo } from "@/lib/types";
import { confirmDeletion } from "@/lib/actions";
import { useAuth } from "@/lib/auth";
import { upperOrNull, useFormDraft } from "@/lib/forms";
import { deleteDriveFile, downloadDriveFile, downloadWordDoDocumento, idDoWord, uploadDocumentoGerado, uploadDriveFile } from "@/lib/googleDrive";
import { GerarDocumentoModal } from "@/components/GerarDocumentoModal";
import { buscarSerieIgpm, calcularReajusteIgpm, formatarPercentual, linkCalculadoraIgpm, usaReajusteIgpm } from "@/lib/igpm";
import { aluguelAntesDaRenovacao, pareceJaRenovado } from "@/lib/renovacao";
import { buscarModelosAtivos } from "@/lib/administradora";
import { gerarPdfDocumento, gerarWordDocumento, type FormatoDownload, resolverAditivoContrato } from "@/lib/documentosModelo";
import { substituirPlaceholders } from "@/lib/placeholders";
import { downloadBlob } from "@/lib/exportContrato";
import type { ModeloContrato } from "@/lib/types";

/** Modelo de aditivo de renovação: usa as datas da prorrogação. */
function ehModeloRenovacao(conteudoModelo: string) {
  return /#prorrogacao_/.test(conteudoModelo);
}

function mesesValidos(valor: string) {
  const n = Math.round(Number(valor));
  return Number.isFinite(n) && n >= 1 && n <= 60 ? n : 12;
}

async function valorReajustadoIgpm(contrato: Contrato) {
  const inicio = contrato.vigencia_final ?? contrato.data_inicio;
  return calcularReajusteIgpm(await buscarSerieIgpm(inicio), inicio, Number(contrato.valor_aluguel ?? 0)).valorReajustado;
}

const tipoLabel: Record<string, string> = {
  aluguel: "Aluguel",
  administracao: "Administração",
  venda: "Venda",
};

export function ContratoDetailPage() {
  const { papel } = useAuth();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [contrato, setContrato] = useState<Contrato | null | undefined>(undefined);
  const [pagamentos, setPagamentos] = useState<PagamentoMensal[]>([]);
  const [laudos, setLaudos] = useState<LaudoVistoria[]>([]);
  const [notas, setNotas] = useState<NotaFiscal[]>([]);
  const [aditivos, setAditivos] = useState<AditivoContratual[]>([]);
  const [pessoas, setPessoas] = useState<Pessoa[]>([]);
  const [laudoUrls, setLaudoUrls] = useState<Record<string, string>>({});
  const [notaUrls, setNotaUrls] = useState<Record<string, string>>({});
  const laudoDraft = useFormDraft(`laudo:${id ?? "novo"}`);
  const aditivoDraft = useFormDraft(`aditivo:${id ?? "novo"}`);
  const [modalAditivo, setModalAditivo] = useState(false);
  const [mesesProrrogacao, setMesesProrrogacao] = useState("12");
  const [modalRenovar, setModalRenovar] = useState(false);
  const [renovacao, setRenovacao] = useState({ meses: "12", valor: "", info: "", link: "", erro: "", pendente: false });
  const [modalDesfazer, setModalDesfazer] = useState(false);
  const [desfazer, setDesfazer] = useState({ meses: "12", valor: "", erro: "", pendente: false });

  async function reload() {
    const [contratoRes, pagamentosRes, laudosRes, notasRes, pessoasRes, aditivosRes] = await Promise.all([
      supabase.from("contratos").select("*, imoveis(*), pessoas(*)").eq("id", id).single<Contrato>(),
      supabase
        .from("pagamentos_mensais")
        .select("*")
        .eq("contrato_id", id)
        .order("mes_referencia", { ascending: true })
        .returns<PagamentoMensal[]>(),
      supabase
        .from("laudos_vistoria")
        .select("*")
        .eq("contrato_id", id)
        .order("data", { ascending: false })
        .returns<LaudoVistoria[]>(),
      supabase
        .from("notas_fiscais")
        .select("*")
        .eq("contrato_id", id)
        .order("data_emissao", { ascending: false })
        .returns<NotaFiscal[]>(),
      supabase.from("pessoas").select("*").order("nome").returns<Pessoa[]>(),
      supabase.from("aditivos_contratuais").select("*").eq("contrato_id", id).order("data", { ascending: false }).returns<AditivoContratual[]>(),
    ]);
    setContrato(contratoRes.data);
    setPagamentos(pagamentosRes.data ?? []);
    setLaudos(laudosRes.data ?? []);
    setNotas(notasRes.data ?? []);
    setPessoas(pessoasRes.data ?? []);
    setAditivos(aditivosRes.data ?? []);
  }

  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    laudos.forEach((l) => {
      if (l.arquivo_url && !laudoUrls[l.id]) {
        supabase.storage
          .from("laudos-vistoria")
          .createSignedUrl(l.arquivo_url, 60 * 5)
          .then(({ data }) => {
            if (data) setLaudoUrls((prev) => ({ ...prev, [l.id]: data.signedUrl }));
          });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [laudos]);

  useEffect(() => {
    notas.forEach((n) => {
      if (n.arquivo_url && !notaUrls[n.id]) {
        supabase.storage
          .from("notas-fiscais")
          .createSignedUrl(n.arquivo_url, 60 * 5)
          .then(({ data }) => {
            if (data) setNotaUrls((prev) => ({ ...prev, [n.id]: data.signedUrl }));
          });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notas]);

  async function handleUpdate(data: ContratoPayload) {
    const { error } = await supabase.rpc("atualizar_contrato_com_pagamentos", { p_id: id, p_payload: data });
    if (error) throw new Error(error.message);
    await reload();
  }

  async function marcarVisitaRealizada() {
    const { error } = await supabase.from("contratos").update({ data_ultima_visita: todayISO() }).eq("id", id);
    if (error) {
      alert(error.message);
      return;
    }
    reload();
  }

  async function handleDelete() {
    if (!contrato) return;
    if (!confirmDeletion("Excluir este contrato, seus pagamentos, laudos e documento gerado?")) return;
    const caminhos = laudos.flatMap((laudo) => laudo.arquivo_url ? [laudo.arquivo_url] : []);
    const { data: documento } = await supabase.from("contratos_gerados").select("drive_file_id").eq("contrato_id", id).maybeSingle<{ drive_file_id: string | null }>();
    const { error } = await supabase.from("contratos").delete().eq("id", id);
    if (error) throw new Error(error.message);
    await Promise.allSettled(laudos.filter((laudo) => laudo.drive_file_id).map((laudo) => deleteDriveFile(laudo.drive_file_id!, "laudo")));
    await Promise.allSettled(aditivos.filter((aditivo) => aditivo.drive_file_id).map((aditivo) => deleteDriveFile(aditivo.drive_file_id!, "aditivo")));
    if (documento?.drive_file_id) await deleteDriveFile(documento.drive_file_id, contrato.tipo === "venda" ? "contrato_venda" : "contrato_locacao");
    if (caminhos.length > 0) await supabase.storage.from("laudos-vistoria").remove(caminhos);
    navigate(`/imoveis/${contrato.imovel_id}`);
  }

  async function togglePagamento(p: PagamentoMensal) {
    const pago = p.status === "pago";
    if (pago && p.valor_repassado !== null) {
      alert("Desfaça o repasse ao proprietário antes de marcar este pagamento como pendente.");
      return;
    }
    const { error } = await supabase
      .from("pagamentos_mensais")
      .update({ status: pago ? "pendente" : "pago", data_pagamento: pago ? null : todayISO() })
      .eq("id", p.id);
    if (error) {
      alert(error.message);
      return;
    }
    reload();
  }

  async function handleCriarLaudo(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const tipo = String(formData.get("tipo"));
    const data = String(formData.get("data"));
    const observacoes = upperOrNull(formData.get("observacoes"));
    const arquivo = formData.get("arquivo") as File | null;

    let uploaded: Awaited<ReturnType<typeof uploadDriveFile>> | null = null;
    if (arquivo && arquivo.size > 0) {
      try {
        uploaded = await uploadDriveFile(arquivo, {
          category: "laudo",
          folders: [data.slice(0, 4), `${contrato?.numero_contrato ?? "SEM NUMERO"} - ${contrato?.imoveis ? enderecoImovel(contrato.imoveis) : "IMOVEL"}`],
          fileName: `LAUDO ${tipo.toUpperCase()} - ${data}`,
        });
      } catch (error) { alert(error instanceof Error ? error.message : "Erro ao enviar laudo."); return; }
    }

    const { error } = await supabase.from("laudos_vistoria").insert({
      contrato_id: id,
      tipo,
      data,
      observacoes,
      arquivo_url: null,
      drive_file_id: uploaded?.id ?? null,
      drive_file_name: uploaded?.name ?? null,
      drive_mime_type: uploaded?.mimeType ?? null,
      drive_file_size: uploaded ? Number(uploaded.size) : null,
    });
    if (error) {
      if (uploaded) await deleteDriveFile(uploaded.id, "laudo");
      alert(error.message);
      return;
    }
    laudoDraft.clearDraft();
    e.currentTarget.reset();
    reload();
  }

  async function excluirLaudo(laudo: LaudoVistoria) {
    if (!confirmDeletion("Excluir este laudo de vistoria?")) return;
    const { error } = await supabase.from("laudos_vistoria").delete().eq("id", laudo.id);
    if (error) {
      alert(error.message);
      return;
    }
    if (laudo.drive_file_id) await deleteDriveFile(laudo.drive_file_id, "laudo");
    if (laudo.arquivo_url) await supabase.storage.from("laudos-vistoria").remove([laudo.arquivo_url]);
    reload();
  }

  async function handleCriarAditivo(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const data = String(form.get("data"));
    const tipo = String(form.get("tipo")) as TipoAditivo;
    const titulo = upperOrNull(form.get("titulo"));
    const descricao = upperOrNull(form.get("descricao"));
    const arquivo = form.get("arquivo") as File | null;
    let uploaded: Awaited<ReturnType<typeof uploadDriveFile>> | null = null;
    try {
      if (arquivo?.size) uploaded = await uploadDriveFile(arquivo, {
        category: "aditivo",
        folders: [data.slice(0, 4), `${contrato?.numero_contrato ?? "SEM NUMERO"} - ${contrato?.imoveis ? enderecoImovel(contrato.imoveis) : "IMOVEL"}`],
        fileName: titulo || `ADITIVO CONTRATUAL ${data}`,
      });
      const { error } = await supabase.from("aditivos_contratuais").insert({
        contrato_id: id, data, tipo, titulo, descricao,
        drive_file_id: uploaded?.id ?? null, drive_file_name: uploaded?.name ?? null,
        drive_mime_type: uploaded?.mimeType ?? null, drive_file_size: uploaded ? Number(uploaded.size) : null,
      });
      if (error) throw new Error(error.message);
      aditivoDraft.clearDraft(); e.currentTarget.reset(); await reload();
    } catch (error) {
      if (uploaded) await deleteDriveFile(uploaded.id, "aditivo").catch(() => undefined);
      alert(error instanceof Error ? error.message : "Erro ao adicionar aditivo.");
    }
  }

  /** Cria o aditivo (o banco dá o número), troca #numero_aditivo, salva o PDF e baixa. */
  async function salvarAditivoGerado(conteudoFinal: string, modelo: ModeloContrato, formato: FormatoDownload) {
    if (!contrato) return;
    const renovacaoDoAditivo = ehModeloRenovacao(modelo.conteudo);
    const meses = mesesValidos(mesesProrrogacao);
    // Calcula o aluguel reajustado antes de criar o aditivo, para não sobrar aditivo sem prorrogação.
    const valorRenovado = renovacaoDoAditivo && usaReajusteIgpm(modelo.conteudo) ? await valorReajustadoIgpm(contrato) : null;
    const tipo: TipoAditivo = /RENOVA|PRORROGA/i.test(modelo.nome) ? "prazo" : "clausulas";
    const inicioProrrogacao = contrato.vigencia_final ?? addMonthsISO(contrato.data_inicio, contrato.duracao_meses ?? 0);
    const descricaoGerado = `GERADO PELO MODELO "${modelo.nome}"` + (renovacaoDoAditivo
      ? `. PRORROGAÇÃO DE ${formatDate(inicioProrrogacao)} ATÉ ${formatDate(addMonthsISO(inicioProrrogacao, meses))}. ALUGUEL ANTERIOR: ${formatBRL(contrato.valor_aluguel)}`
      : "");
    const { data: criado, error } = await supabase
      .from("aditivos_contratuais")
      .insert({ contrato_id: id, data: todayISO(), tipo, titulo: modelo.nome, descricao: descricaoGerado })
      .select("*")
      .single<AditivoContratual>();
    if (error) throw new Error(error.message);

    const numero = criado.numero ?? "";
    const conteudo = substituirPlaceholders(conteudoFinal, { numero_aditivo: numero });
    const nomeArquivo = `${numero.replace("/", "-")} - ${modelo.nome}.pdf`;
    try {
      const cabecalho = { numeroContrato: numero, data: criado.data, tipoImovel: contrato.imoveis?.tipo_imovel ?? null };
      const blob = await gerarPdfDocumento(conteudo, cabecalho);
      const word = await gerarWordDocumento(conteudo, cabecalho);
      const uploaded = await uploadDocumentoGerado(new File([blob], nomeArquivo, { type: "application/pdf" }), word, {
        category: "aditivo",
        folders: [criado.data.slice(0, 4), `${contrato.numero_contrato ?? "SEM NUMERO"} - ${contrato.imoveis ? enderecoImovel(contrato.imoveis) : "IMOVEL"}`],
        fileName: nomeArquivo,
      });
      const { error: updateError } = await supabase.from("aditivos_contratuais").update({
        drive_file_id: uploaded.id, drive_file_name: uploaded.name, drive_mime_type: uploaded.mimeType, drive_file_size: Number(uploaded.size),
      }).eq("id", criado.id);
      if (updateError) throw new Error(updateError.message);
      if (formato === "docx") downloadBlob(word, nomeArquivo.replace(/\.pdf$/, ".docx"));
      else downloadBlob(blob, nomeArquivo);
    } catch (err) {
      await reload();
      throw new Error(`O aditivo ${numero} foi criado, mas o PDF não foi salvo: ${err instanceof Error ? err.message : "erro desconhecido"}. Exclua o aditivo e gere de novo, ou anexe o arquivo manualmente.`);
    }
    if (renovacaoDoAditivo) {
      const { error: erroRenovar } = await supabase.rpc("renovar_contrato", { p_contrato_id: id, p_meses: meses, p_valor_aluguel: valorRenovado });
      await reload();
      if (erroRenovar) throw new Error(`O aditivo ${numero} foi salvo, mas o contrato não foi prorrogado: ${erroRenovar.message}. Use o botão "Renovar contrato".`);
      return;
    }
    await reload();
  }

  /** Evita prorrogar duas vezes: cada renovação soma mais um período ao contrato. */
  function confirmarSeJaRenovado(meses: number) {
    if (!contrato?.vigencia_final || !pareceJaRenovado(contrato.vigencia_final, todayISO())) return true;
    return window.confirm(
      `ATENÇÃO: este contrato já vai até ${formatDate(contrato.vigencia_final)}. Parece que já foi renovado.\n\n` +
      `Se continuar, ele passará a ir de ${formatDate(contrato.vigencia_final)} até ${formatDate(addMonthsISO(contrato.vigencia_final, meses))}, com novo reajuste.\n\n` +
      `Para refazer um aditivo, cancele e use "Desfazer renovação" antes. Renovar mesmo assim?`,
    );
  }

  function abrirDesfazer() {
    if (!contrato) return;
    const valor = aluguelAntesDaRenovacao(contrato, pagamentos, 12);
    setDesfazer({ meses: "12", valor: valor != null ? String(valor) : "", erro: "", pendente: false });
    setModalDesfazer(true);
  }

  async function confirmarDesfazer() {
    const valor = Number(desfazer.valor.replace(",", "."));
    const meses = Number(desfazer.meses);
    if (!Number.isInteger(meses) || meses < 1) { setDesfazer((d) => ({ ...d, erro: "Informe quantos meses devem ser desfeitos." })); return; }
    if (!(valor > 0)) { setDesfazer((d) => ({ ...d, erro: "Informe o aluguel que valia antes da renovação." })); return; }
    setDesfazer((d) => ({ ...d, pendente: true, erro: "" }));
    const { error } = await supabase.rpc("desfazer_renovacao", { p_contrato_id: id, p_meses: meses, p_valor_aluguel: valor });
    if (error) { setDesfazer((d) => ({ ...d, pendente: false, erro: error.message })); return; }
    setModalDesfazer(false);
    await reload();
  }

  async function abrirRenovar() {
    if (!contrato) return;
    setRenovacao({ meses: "12", valor: contrato.valor_aluguel != null ? String(contrato.valor_aluguel) : "", info: "", link: "", erro: "", pendente: false });
    setModalRenovar(true);
  }

  async function calcularIgpmRenovacao() {
    if (!contrato) return;
    setRenovacao((r) => ({ ...r, pendente: true, erro: "", info: "", link: "" }));
    try {
      const inicio = contrato.vigencia_final ?? contrato.data_inicio;
      const r = calcularReajusteIgpm(await buscarSerieIgpm(inicio), inicio, Number(contrato.valor_aluguel ?? 0));
      setRenovacao((atual) => ({ ...atual, pendente: false, valor: String(r.valorReajustado), link: linkCalculadoraIgpm(r), info: `IGP-M acumulado de ${r.periodo}: ${formatarPercentual(r.acumulado)}${r.acumulado > 0 ? "" : " (sem redução do aluguel)"}.` }));
    } catch (err) {
      setRenovacao((atual) => ({ ...atual, pendente: false, erro: err instanceof Error ? err.message : "Erro ao consultar o IGP-M." }));
    }
  }

  async function confirmarRenovar() {
    const valor = renovacao.valor.trim() === "" ? null : Number(renovacao.valor.replace(",", "."));
    if (valor !== null && !(valor > 0)) { setRenovacao((r) => ({ ...r, erro: "Informe um valor de aluguel válido." })); return; }
    if (!confirmarSeJaRenovado(mesesValidos(renovacao.meses))) return;
    setRenovacao((r) => ({ ...r, pendente: true, erro: "" }));
    const { error } = await supabase.rpc("renovar_contrato", { p_contrato_id: id, p_meses: mesesValidos(renovacao.meses), p_valor_aluguel: valor });
    if (error) { setRenovacao((r) => ({ ...r, pendente: false, erro: error.message })); return; }
    setModalRenovar(false);
    await reload();
  }

  async function excluirAditivo(aditivo: AditivoContratual) {
    if (!confirmDeletion(`Excluir o aditivo ${aditivo.numero ?? "selecionado"}?`)) return;
    const { error } = await supabase.from("aditivos_contratuais").delete().eq("id", aditivo.id);
    if (error) { alert(error.message); return; }
    if (aditivo.drive_file_id) await deleteDriveFile(aditivo.drive_file_id, "aditivo");
    await reload();
    // Excluir o documento não mexe nas datas: oferece voltar a vigência também.
    if (aditivo.tipo === "prazo" && contrato?.tipo !== "venda" && window.confirm("O aditivo foi excluído, mas a vigência e o aluguel do contrato continuam como estavam.\n\nQuer desfazer também a renovação?")) abrirDesfazer();
  }

  async function alternarNaoRenovar(valor: boolean) {
    const { error } = await supabase.rpc("definir_nao_renovar", { p_contrato_id: id, p_nao_renovar: valor });
    if (error) { alert(error.message); return; }
    await reload();
  }

  if (contrato === undefined) return <LoadingState />;
  if (contrato === null) return <p className="text-sm text-slate-500">Contrato não encontrado.</p>;

  const imovel = contrato.imoveis as Imovel;
  const hoje = todayISO();
  const contratosAtivosPorImovel =
    contrato.status === "ativo" ? new Map([[imovel.id, contrato]]) : new Map<string, Contrato>();
  const proximaVisita =
    contrato.periodo_visita_dias && contrato.data_ultima_visita
      ? addDaysISO(contrato.data_ultima_visita, contrato.periodo_visita_dias)
      : null;

  return (
    <div className="space-y-8">
      <div>
        <PageHeader
          title={`Contrato ${contrato.numero_contrato ? contrato.numero_contrato + " — " : ""}${tipoLabel[contrato.tipo]} — ${enderecoImovel(imovel)}`}
          action={{ href: `/contratos/${id}/documento`, label: "Documento do contrato" }}
        />
        {(papel === "admin" || papel === "corretor") ? (
          <ContratoForm
            onSubmit={handleUpdate}
            mode="edit"
            imoveis={[imovel]}
            pessoas={pessoas}
            defaultValues={contrato}
            contratosAtivosPorImovel={contratosAtivosPorImovel}
          />
        ) : (
          <Card className="p-4 text-sm text-slate-600">
            Seu perfil financeiro possui acesso somente para consulta aos dados do contrato.
          </Card>
        )}
        <div className="max-w-2xl mt-4">
          {contrato.tipo !== "venda" && (papel === "admin" || papel === "corretor") && (
            <label className="mb-4 flex items-start gap-2 rounded-xl border border-slate-200 bg-white p-3 text-sm">
              <input type="checkbox" className="mt-0.5" checked={Boolean(contrato.nao_renovar)} onChange={(e) => alternarNaoRenovar(e.target.checked)} />
              <span><b>Não renovar este contrato</b><span className="block text-slate-500">Sai dos avisos de contratos a vencer e vencidos do painel.</span></span>
            </label>
          )}
          {papel === "admin" && <Button type="button" variant="danger" onClick={handleDelete}>Excluir contrato</Button>}
        </div>
      </div>

      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-medium text-slate-900">Aditivos contratuais</h2>
          {(papel === "admin" || papel === "corretor") && (
            <div className="flex flex-wrap gap-2">
              {contrato.tipo !== "venda" && <Button type="button" variant="secondary" onClick={abrirRenovar} title="Prorroga o contrato sem gerar documento (por exemplo, quando o aditivo já foi feito)">Renovar contrato</Button>}
              {contrato.tipo !== "venda" && papel === "admin" && <Button type="button" variant="secondary" onClick={abrirDesfazer} title="Volta o fim da vigência e o aluguel quando o contrato foi renovado a mais">Desfazer renovação</Button>}
              <Button type="button" variant="secondary" onClick={() => setModalAditivo(true)}>Gerar aditivo pelo modelo</Button>
            </div>
          )}
        </div>
        <GerarDocumentoModal
          open={modalAditivo}
          titulo="Gerar aditivo pelo modelo"
          aviso={<div className="space-y-2">
            <p>O aditivo usa os dados atuais deste contrato. O número do aditivo (#numero_aditivo) é preenchido ao salvar.</p>
            <p>No <b>aditivo de renovação</b>, ao salvar o contrato é prorrogado automaticamente: a vigência passa a ir até o fim da prorrogação, o aluguel passa ao valor reajustado pelo IGP-M e{contrato.tipo === "administracao" ? " as mensalidades dos meses novos são criadas" : " o contrato sai dos avisos de vencido"}.</p>
            <label className="flex items-center gap-2">Prorrogar por <input type="number" min={1} max={60} value={mesesProrrogacao} onChange={(e) => setMesesProrrogacao(e.target.value)} className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-slate-900" /> meses (só no aditivo de renovação)</label>
            {contrato.vigencia_final && <p>Período da renovação: <b>{formatDate(contrato.vigencia_final)}</b> até <b>{formatDate(addMonthsISO(contrato.vigencia_final, mesesValidos(mesesProrrogacao)))}</b>.</p>}
            {pareceJaRenovado(contrato.vigencia_final, hoje) && <p className="rounded-lg bg-red-50 px-3 py-2 text-red-700"><b>Este contrato parece já renovado.</b> Um novo aditivo de renovação soma mais um período e mais um reajuste. Para refazer o aditivo, feche esta janela e use antes o botão "Desfazer renovação".</p>}
          </div>}
          carregarModelos={() => buscarModelosAtivos("aditivo_contrato", contrato.tipo)}
          resolver={async (conteudoModelo) => {
            if (!ehModeloRenovacao(conteudoModelo)) return resolverAditivoContrato(contrato, conteudoModelo);
            if (!confirmarSeJaRenovado(mesesValidos(mesesProrrogacao))) throw new Error("Geração cancelada: o contrato já está renovado.");
            return resolverAditivoContrato({ ...contrato, duracao_meses: mesesValidos(mesesProrrogacao) }, conteudoModelo);
          }}
          rotuloSalvar="Salvar e baixar PDF"
          onSalvar={salvarAditivoGerado}
          onClose={() => setModalAditivo(false)}
        />
        <Modal open={modalRenovar} title="Renovar contrato" onClose={() => !renovacao.pendente && setModalRenovar(false)}>
          <div className="space-y-4">
            <p className="text-sm text-slate-600">
              Prorroga a vigência a partir de <b>{formatDate(contrato.vigencia_final)}</b> e aplica o novo aluguel. Use quando o aditivo de renovação já foi feito.
              {contrato.tipo === "administracao" && " As mensalidades dos meses novos são criadas com o novo valor."}
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Prorrogar por (meses)" htmlFor="renovar_meses"><Input id="renovar_meses" type="number" min={1} max={60} value={renovacao.meses} onChange={(e) => setRenovacao((r) => ({ ...r, meses: e.target.value }))} /></Field>
              <Field label="Aluguel a partir da renovação (R$)" htmlFor="renovar_valor"><Input id="renovar_valor" type="number" step="0.01" min={0.01} value={renovacao.valor} onChange={(e) => setRenovacao((r) => ({ ...r, valor: e.target.value }))} /></Field>
            </div>
            <p className="text-sm text-slate-500">
              Novo fim da vigência: <b>{contrato.vigencia_final ? formatDate(addMonthsISO(contrato.vigencia_final, mesesValidos(renovacao.meses))) : "-"}</b>
            </p>
            <Button type="button" variant="secondary" disabled={renovacao.pendente} onClick={calcularIgpmRenovacao}>Calcular aluguel pelo IGP-M</Button>
            {renovacao.info && (
              <p className="text-sm text-brand-800">
                {renovacao.info}{" "}
                {renovacao.link && <a href={renovacao.link} target="_blank" rel="noreferrer" className="font-semibold underline">Conferir no Banco Central</a>}
              </p>
            )}
            {renovacao.erro && <ErrorState message={renovacao.erro} />}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" disabled={renovacao.pendente} onClick={() => setModalRenovar(false)}>Cancelar</Button>
              <Button type="button" disabled={renovacao.pendente} onClick={confirmarRenovar}>{renovacao.pendente ? "Salvando..." : "Confirmar renovação"}</Button>
            </div>
          </div>
        </Modal>
        <Modal open={modalDesfazer} title="Desfazer renovação" onClose={() => !desfazer.pendente && setModalDesfazer(false)}>
          <div className="space-y-4">
            <p className="text-sm text-slate-600">
              Use quando o contrato foi renovado a mais ou quando precisar refazer o aditivo. Volta a vigência e o aluguel.
              {contrato.tipo === "administracao" && " As mensalidades pendentes dos meses desfeitos são apagadas; meses já recebidos nunca são."}
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Desfazer quantos meses" htmlFor="desfazer_meses"><Input id="desfazer_meses" type="number" min={1} value={desfazer.meses} onChange={(e) => {
                const meses = e.target.value;
                const valor = aluguelAntesDaRenovacao(contrato, pagamentos, Number(meses));
                setDesfazer((d) => ({ ...d, meses, valor: valor != null ? String(valor) : contrato.tipo === "administracao" ? "" : d.valor }));
              }} /></Field>
              <Field label="Aluguel que valia antes (R$)" htmlFor="desfazer_valor"><Input id="desfazer_valor" type="number" step="0.01" min={0.01} value={desfazer.valor} onChange={(e) => setDesfazer((d) => ({ ...d, valor: e.target.value }))} /></Field>
            </div>
            <p className="text-sm text-slate-500">
              Fim da vigência: de <b>{formatDate(contrato.vigencia_final)}</b> volta para <b>{contrato.vigencia_final && Number(desfazer.meses) >= 1 ? formatDate(addMonthsISO(contrato.vigencia_final, -Math.round(Number(desfazer.meses)))) : "-"}</b>.
              Aluguel atual: <b>{formatBRL(contrato.valor_aluguel)}</b>. O valor anterior aparece no texto do aditivo.
            </p>
            {desfazer.erro && <ErrorState message={desfazer.erro} />}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" disabled={desfazer.pendente} onClick={() => setModalDesfazer(false)}>Cancelar</Button>
              <Button type="button" variant="danger" disabled={desfazer.pendente} onClick={confirmarDesfazer}>{desfazer.pendente ? "Salvando..." : "Desfazer renovação"}</Button>
            </div>
          </div>
        </Modal>
        <Card className="p-4">
          {(papel === "admin" || papel === "corretor") && (
            <form ref={aditivoDraft.formRef} onSubmit={handleCriarAditivo} onInput={aditivoDraft.saveDraft} onChange={aditivoDraft.saveDraft} className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Número" htmlFor="numero_aditivo"><Input id="numero_aditivo" value="GERADO AUTOMATICAMENTE AO SALVAR" disabled /></Field>
              <Field label="Data" htmlFor="data_aditivo"><Input id="data_aditivo" name="data" type="date" required defaultValue={hoje} /></Field>
              <Field label="Tipo de alteração" htmlFor="tipo_aditivo"><Select id="tipo_aditivo" name="tipo"><option value="prazo">Prazo</option><option value="valor">Valor</option><option value="clausulas">Cláusulas</option><option value="outro">Outro</option></Select></Field>
              <Field label="Título" htmlFor="titulo_aditivo"><Input id="titulo_aditivo" name="titulo" placeholder="EX.: PRORROGAÇÃO DE PRAZO" /></Field>
              <div className="sm:col-span-2"><Field label="Descrição das alterações" htmlFor="descricao_aditivo"><Textarea id="descricao_aditivo" name="descricao" rows={3} required /></Field></div>
              <div className="sm:col-span-2"><Field label="Documento do aditivo (opcional)" htmlFor="arquivo_aditivo"><input id="arquivo_aditivo" name="arquivo" type="file" accept=".pdf,.doc,.docx,image/*" className="text-sm" /></Field></div>
              <div className="sm:col-span-2"><Button type="submit">Adicionar aditivo</Button></div>
            </form>
          )}
          {aditivos.length ? <ul className="divide-y divide-slate-100">{aditivos.map((aditivo) => <li key={aditivo.id} className="flex items-center justify-between gap-4 py-3 text-sm"><div><p className="font-semibold text-slate-800">{aditivo.numero ?? "SEM NÚMERO"} · {aditivo.titulo ?? "ADITIVO CONTRATUAL"}</p><p className="text-xs text-slate-500">{formatDate(aditivo.data)} · {aditivo.tipo === "prazo" ? "Prazo" : aditivo.tipo === "valor" ? "Valor" : aditivo.tipo === "clausulas" ? "Cláusulas" : "Outro"}</p>{aditivo.descricao && <p className="mt-1 text-slate-600">{aditivo.descricao}</p>}</div><div className="flex shrink-0 flex-col gap-2 sm:flex-row">{aditivo.drive_file_id && aditivo.drive_file_name && <Button type="button" variant="secondary" onClick={() => downloadDriveFile(aditivo.drive_file_id!, aditivo.drive_file_name!, aditivo.drive_mime_type)}>{idDoWord(aditivo.drive_file_id) ? "Baixar PDF" : "Baixar"}</Button>}{idDoWord(aditivo.drive_file_id) && <Button type="button" variant="secondary" onClick={() => downloadWordDoDocumento(aditivo.drive_file_id!, aditivo.drive_file_name ?? "aditivo.pdf").catch((err) => alert(err instanceof Error ? err.message : "Erro ao baixar o Word."))}>Baixar Word</Button>}{papel === "admin" && <Button type="button" variant="danger" onClick={() => excluirAditivo(aditivo)}>Excluir</Button>}</div></li>)}</ul> : <p className="text-sm text-slate-500">Nenhum aditivo cadastrado.</p>}
        </Card>
      </div>

      {contrato.periodo_visita_dias && (
        <div>
          <h2 className="font-medium text-slate-900 mb-3">Visitas periódicas</h2>
          <Card className="p-4 text-sm text-slate-700 flex items-center justify-between">
            <div>
              <p>Período configurado: a cada {contrato.periodo_visita_dias} dias</p>
              <p>Última visita: {formatDate(contrato.data_ultima_visita)}</p>
              {proximaVisita && (
                <p>
                  Próxima visita: {formatDate(proximaVisita)}{" "}
                  {diffDiasISO(proximaVisita, hoje) <= 2 && (
                    <Badge color={diffDiasISO(proximaVisita, hoje) < 0 ? "red" : "yellow"}>
                      {diffDiasISO(proximaVisita, hoje) < 0 ? "atrasada" : "avisar inquilino"}
                    </Badge>
                  )}
                </p>
              )}
            </div>
            {(papel === "admin" || papel === "corretor") && (
              <Button type="button" variant="secondary" onClick={marcarVisitaRealizada}>Marcar visita realizada</Button>
            )}
          </Card>
        </div>
      )}

      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-medium text-slate-900">Pagamentos à imobiliária</h2>
        </div>
        <Card>
          {pagamentos.length > 0 ? (
            <ul className="divide-y divide-slate-100">
              {pagamentos.map((p) => {
                const atrasado = p.status === "pendente" && p.data_vencimento < hoje;
                return (
                  <li key={p.id} className="px-4 py-3 flex items-center justify-between text-sm">
                    <div>
                      <span className="font-medium">{formatMonth(p.mes_referencia.slice(0, 7))}</span>
                      <span className="text-slate-500"> · referência {formatBRL(p.valor_bruto)} · receita da imobiliária {formatBRL(p.valor)} · vencimento {formatDate(p.data_vencimento)}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge color={p.status === "pago" ? "green" : atrasado ? "red" : "yellow"}>
                        {p.status === "pago" ? contrato.tipo === "administracao" && contrato.recebimento_aluguel === "imobiliaria" ? "aluguel recebido" : "receita recebida" : atrasado ? "atrasado" : "pendente"}
                      </Badge>
                      {(papel === "admin" || papel === "financeiro") && <Button
                        type="button"
                        variant="secondary"
                        disabled={p.status === "pago" && p.valor_repassado !== null}
                        onClick={() => togglePagamento(p)}
                      >
                        {p.status === "pago" ? "Desfazer recebimento" : contrato.tipo === "administracao" && contrato.recebimento_aluguel === "imobiliaria" ? "Registrar aluguel recebido" : "Registrar comissão recebida"}
                      </Button>}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="text-center text-slate-500 py-8 text-sm">Nenhum pagamento gerado.</div>
          )}
        </Card>
      </div>

      <div>
        <h2 className="font-medium text-slate-900 mb-3">Laudos de vistoria</h2>
        <Card className="p-4">
          {(papel === "admin" || papel === "corretor") && (
            <form ref={laudoDraft.formRef} onSubmit={handleCriarLaudo} onInput={laudoDraft.saveDraft} onChange={laudoDraft.saveDraft} className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Tipo" htmlFor="tipo_laudo">
                <Select id="tipo_laudo" name="tipo">
                  <option value="entrada">Entrada</option>
                  <option value="renovacao">Renovação contratual</option>
                  <option value="saida">Saída</option>
                </Select>
              </Field>
              <Field label="Data" htmlFor="data_laudo">
                <Input id="data_laudo" name="data" type="date" required defaultValue={hoje} />
              </Field>
              <div className="col-span-2">
                <Field label="Observações" htmlFor="observacoes_laudo">
                  <Textarea id="observacoes_laudo" name="observacoes" rows={2} />
                </Field>
              </div>
              <div className="col-span-2">
                <Field label="Arquivo (PDF/imagem, opcional)" htmlFor="arquivo_laudo">
                  <input type="file" id="arquivo_laudo" name="arquivo" accept=".pdf,image/*" className="text-sm" />
                </Field>
              </div>
              <div className="col-span-2">
                <Button type="submit">Adicionar laudo</Button>
              </div>
            </form>
          )}

          {laudos.length > 0 ? (
            <ul className="divide-y divide-slate-100">
              {laudos.map((l) => (
                <li key={l.id} className="py-2 flex items-center justify-between text-sm">
                  <div>
                    <Badge color="blue">{l.tipo === "entrada" ? "Entrada" : l.tipo === "saida" ? "Saída" : "Renovação"}</Badge>
                    <span className="ml-2 font-medium text-slate-700">{l.numero ?? "SEM NÚMERO"}</span>
                    <span className="ml-2 text-slate-700">{formatDate(l.data)}</span>
                    {l.drive_file_id && l.drive_file_name ? (
                      <button type="button" onClick={() => downloadDriveFile(l.drive_file_id!, l.drive_file_name!, l.drive_mime_type)} className="ml-2 text-brand-700 hover:underline">baixar do Drive</button>
                    ) : laudoUrls[l.id] && (
                      <a href={laudoUrls[l.id]} target="_blank" rel="noreferrer" className="ml-2 text-brand-700 hover:underline">
                        ver arquivo
                      </a>
                    )}
                  </div>
                  {(papel === "admin" || papel === "corretor") && <Button type="button" variant="danger" onClick={() => excluirLaudo(l)}>Excluir</Button>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">Nenhum laudo cadastrado ainda.</p>
          )}
        </Card>
      </div>

      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-medium text-slate-900">Notas fiscais vinculadas</h2>
          {(papel === "admin" || papel === "financeiro") && (
            <Link to={`/notas-fiscais/nova?contrato_id=${id}`} className="text-sm text-brand-700 hover:underline">
              + Nova nota fiscal
            </Link>
          )}
        </div>
        <Card>
          {notas.length > 0 ? (
            <ul className="divide-y divide-slate-100">
              {notas.map((n) => (
                <li key={n.id} className="px-4 py-3 flex items-center justify-between text-sm">
                  <span>
                    {n.numero ?? "s/n"} · {formatBRL(n.valor)} · {formatDate(n.data_emissao)}
                  </span>
                  {n.drive_file_id && n.drive_file_name ? (
                    <button type="button" onClick={() => downloadDriveFile(n.drive_file_id!, n.drive_file_name!, n.drive_mime_type)} className="text-brand-700 hover:underline">baixar do Drive</button>
                  ) : notaUrls[n.id] && (
                    <a href={notaUrls[n.id]} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                      ver arquivo
                    </a>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-center text-slate-500 py-8 text-sm">Nenhuma nota fiscal vinculada.</div>
          )}
        </Card>
      </div>
    </div>
  );
}

import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { supabase } from "@/lib/supabase";
import { PageHeader, Card, Field, Select, Input, Button, Badge, LoadingState, ErrorState } from "@/components/ui";
import { Modal } from "@/components/Modal";
import { RichTextEditor } from "@/components/RichTextEditor";
import { DocumentoContratoView } from "@/components/DocumentoContratoView";
import { resolverPlaceholders, substituirPlaceholders } from "@/lib/placeholders";
import { enderecoImovel } from "@/lib/imovelLabel";
import { fetchLetterheadDataUrl } from "@/lib/letterhead";
import { downloadBlob, exportContratoDocx, gerarContratoPdfBase64, gerarContratoPdfBlob } from "@/lib/exportContrato";
import { enviarParaAssinatura, consultarStatusAssinatura, obterDocumentoAssinado, blobParaBase64, STATUS_LABEL } from "@/lib/assinafy";
import { deleteDriveFile, downloadDriveFile, getDriveFileBlob, uploadDriveFile, type DriveUploadOptions } from "@/lib/googleDrive";
import { confirmDeletion } from "@/lib/actions";
import type { Contrato, ContratoGerado, ModeloContrato } from "@/lib/types";
import type { CabecalhoDocumento } from "@/lib/contratoDocumento";
import {
  buscarAutorizacaoDoImovel,
  buscarDadosAdministradora,
  camposAdministradoraFaltando,
  usaContratoAdministracao,
  usaDadosAdministradora,
  type DadosAdministradora,
} from "@/lib/administradora";
import type { AutorizacaoAdministracao } from "@/lib/types";
import { CadastroIncompletoError, exigirCadastrosCompletos, type ItemIncompleto } from "@/lib/cadastro";
import { CadastroIncompletoAviso } from "@/components/CadastroIncompletoAviso";

/**
 * Busca o que o modelo precisa sobre a ADMINISTRADORA e avisa antes de gerar
 * um contrato com campos em branco.
 */
async function carregarDadosAdministracao(conteudoModelo: string, imovelId: string) {
  let administradora: DadosAdministradora | null = null;
  let autorizacao: AutorizacaoAdministracao | null = null;

  if (usaDadosAdministradora(conteudoModelo)) {
    administradora = await buscarDadosAdministradora();
    const faltando = camposAdministradoraFaltando(administradora);
    if (faltando.length > 0) {
      throw new Error(`Preencha os Dados da imobiliária em Modelos de Contrato antes de gerar este documento. Faltam: ${faltando.join(", ")}.`);
    }
  }
  if (usaContratoAdministracao(conteudoModelo)) {
    autorizacao = await buscarAutorizacaoDoImovel(imovelId);
    if (!autorizacao) {
      throw new Error("Este imóvel não está em nenhum contrato de administração ativo. Cadastre-o em Autorizações de administração (com o proprietário e o imóvel) antes de gerar.");
    }
  }
  return { administradora, autorizacao };
}

export function ContratoDocumentoPage() {
  const { id } = useParams<{ id: string }>();
  const draftKey = `form-draft:contrato-documento:${id ?? "novo"}`;

  const [contrato, setContrato] = useState<Contrato | null | undefined>(undefined);
  const [modelos, setModelos] = useState<ModeloContrato[]>([]);
  const [modeloId, setModeloId] = useState("");
  const [gerado, setGerado] = useState<ContratoGerado | null | undefined>(undefined);
  const [conteudo, setConteudo] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cadastros, setCadastros] = useState<ItemIncompleto[] | null>(null);
  const [exportando, setExportando] = useState<"pdf" | "docx" | null>(null);
  const [assinaturaPending, setAssinaturaPending] = useState(false);
  const [importPending, setImportPending] = useState(false);
  const [modalAssinatura, setModalAssinatura] = useState(false);
  const [emailProprietario, setEmailProprietario] = useState("");
  const [emailPessoa, setEmailPessoa] = useState("");
  const [erroModalAssinatura, setErroModalAssinatura] = useState<string | null>(null);
  const [nomePrimeiroAssinante, setNomePrimeiroAssinante] = useState("");
  const [trocaTipo, setTrocaTipo] = useState(false);
  const [trocandoTipo, setTrocandoTipo] = useState(false);
  const [erroTrocaTipo, setErroTrocaTipo] = useState<string | null>(null);
  // Documento gerado de modelo com a ADMINISTRADORA: quem assina pelo locador é a imobiliária.
  const assinaComoAdministradora = contrato?.tipo === "administracao" && /ADMINISTRADORA/.test(conteudo);

  async function reload() {
    setError(null);
    setContrato(undefined);
    setGerado(undefined);
    const [contratoRes, geradoRes] = await Promise.all([
      supabase.from("contratos").select("*, imoveis(*, proprietarios(*)), pessoas(*)").eq("id", id).single<Contrato>(),
      supabase.from("contratos_gerados").select("*").eq("contrato_id", id).maybeSingle<ContratoGerado>(),
    ]);
    setContrato(contratoRes.data);
    setGerado(geradoRes.data ?? null);
    if (geradoRes.data) {
      const draft = sessionStorage.getItem(draftKey);
      setConteudo(draft ?? geradoRes.data.conteudo);
    }

    if (contratoRes.data) {
      const { data: modelosData } = await supabase
        .from("modelos_contrato")
        .select("*")
        .eq("tipo_operacao", contratoRes.data.tipo)
        .eq("categoria", "contrato")
        .eq("arquivado", false)
        .order("nome")
        .returns<ModeloContrato[]>();
      setModelos(modelosData ?? []);
      if (modelosData && modelosData.length > 0) setModeloId(modelosData[0].id);
    }
  }

  async function trocarTipo() {
    if (!contrato) return;
    setTrocandoTipo(true);
    setErroTrocaTipo(null);
    const novo = contrato.tipo === "administracao" ? "aluguel" : "administracao";
    const { error } = await supabase.rpc("mudar_tipo_contrato", { p_contrato_id: contrato.id, p_tipo: novo });
    setTrocandoTipo(false);
    if (error) {
      setErroTrocaTipo(error.message.includes("schema cache") ? "A função mudar_tipo_contrato ainda não foi criada no banco (rode o SQL)." : error.message);
      return;
    }
    setTrocaTipo(false);
    setCadastros(null);
    await reload();
  }

  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function gerarDocumento() {
    if (!contrato || !modeloId) return;
    setPending(true);
    setError(null);
    setCadastros(null);
    try {
      const modelo = modelos.find((m) => m.id === modeloId);
      if (!modelo) throw new Error("Selecione um modelo.");
      const proprietario = contrato.imoveis?.proprietarios;
      if (!proprietario) throw new Error("O imóvel deste contrato não tem proprietário cadastrado.");

      exigirCadastrosCompletos([
        { registro: proprietario, tipo: "proprietario", papel: contrato.tipo === "venda" ? "VENDEDOR(A)" : "LOCADOR(A)" },
        { registro: contrato.pessoas, tipo: "cliente", papel: contrato.tipo === "venda" ? "COMPRADOR(A)" : "LOCATÁRIO(A)" },
        { registro: contrato.imoveis, tipo: "imovel", papel: "IMÓVEL" },
      ]);
      const { administradora, autorizacao } = await carregarDadosAdministracao(modelo.conteudo, contrato.imovel_id);

      const valores = resolverPlaceholders({
        contrato,
        imovel: contrato.imoveis!,
        proprietario,
        pessoa: contrato.pessoas ?? null,
        administradora,
        autorizacao,
      });
      const conteudoGerado = substituirPlaceholders(modelo.conteudo, valores);

      const { data, error } = await supabase
        .from("contratos_gerados")
        .insert({ contrato_id: id, modelo_id: modeloId, conteudo: conteudoGerado })
        .select("*")
        .single<ContratoGerado>();
      if (error) throw new Error(error.message);
      setGerado(data);
      setConteudo(data.conteudo);
      sessionStorage.removeItem(draftKey);
    } catch (err) {
      if (err instanceof CadastroIncompletoError) setCadastros(err.itens);
      else setError(err instanceof Error ? err.message : "Erro ao gerar documento.");
    } finally {
      setPending(false);
    }
  }

  async function importarArquivo(file: File) {
    setError(null);
    setImportPending(true);
    let uploaded: Awaited<ReturnType<typeof uploadDriveFile>> | null = null;
    try {
      if (file.type !== "application/pdf") throw new Error("Envie um arquivo PDF.");
      uploaded = await uploadDriveFile(file, { ...driveOptions(), fileName: file.name });
      const dadosArquivo = {
        arquivo_importado_drive_file_id: uploaded.id,
        arquivo_importado_drive_file_name: uploaded.name,
        arquivo_importado_drive_mime_type: uploaded.mimeType,
        arquivo_importado_drive_file_size: Number(uploaded.size),
      };
      const query = gerado
        ? supabase.from("contratos_gerados").update(dadosArquivo).eq("id", gerado.id)
        : supabase.from("contratos_gerados").insert({ contrato_id: id, modelo_id: null, conteudo: "", origem: "importado", ...dadosArquivo });
      const { data, error } = await query.select("*").single<ContratoGerado>();
      if (error) throw new Error(error.message);
      const previousId = gerado?.arquivo_importado_drive_file_id;
      setGerado(data);
      if (previousId && previousId !== uploaded.id) await deleteDriveFile(previousId, driveOptions().category);
    } catch (err) {
      if (uploaded) await deleteDriveFile(uploaded.id, driveOptions().category).catch(() => undefined);
      setError(err instanceof Error ? err.message : "Erro ao importar arquivo.");
    } finally {
      setImportPending(false);
    }
  }

  async function salvarAlteracoes() {
    if (!gerado) return;
    setPending(true);
    setError(null);
    try {
      const { error } = await supabase.from("contratos_gerados").update({ conteudo }).eq("id", gerado.id);
      if (error) throw new Error(error.message);
      sessionStorage.removeItem(draftKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao salvar alterações.");
    } finally {
      setPending(false);
    }
  }

  function handleConteudoChange(next: string) {
    setConteudo(next);
    sessionStorage.setItem(draftKey, next);
  }

  async function exportarPDF() {
    setExportando("pdf");
    setError(null);
    try {
      const letterheadDataUrl = await fetchLetterheadDataUrl();
      const blob = gerarContratoPdfBlob(conteudo, { letterheadDataUrl, cabecalho });
      const fileName = `CONTRATO${contrato?.numero_contrato ? " " + contrato.numero_contrato.replace("/", "-") : ""}.pdf`;
      downloadBlob(blob, fileName);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao exportar PDF.");
    } finally {
      setExportando(null);
    }
  }

  async function exportarWord() {
    setExportando("docx");
    setError(null);
    try {
      const letterheadDataUrl = await fetchLetterheadDataUrl();
      await exportContratoDocx(conteudo, { numeroContrato: contrato?.numero_contrato, letterheadDataUrl, cabecalho });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao exportar Word.");
    } finally {
      setExportando(null);
    }
  }

  async function abrirModalAssinatura() {
    if (!contrato) return;
    setErroModalAssinatura(null);
    setEmailPessoa(contrato.pessoas?.email ?? "");
    if (assinaComoAdministradora) {
      // Na locação administrada o proprietário não assina: a imobiliária assina por si e como procuradora.
      try {
        const adm = await buscarDadosAdministradora();
        setNomePrimeiroAssinante(adm?.adm_razao_social ?? "Imobiliária");
        setEmailProprietario(adm?.adm_email ?? "");
      } catch {
        setNomePrimeiroAssinante("Imobiliária");
        setEmailProprietario("");
      }
    } else {
      setNomePrimeiroAssinante(contrato.imoveis?.proprietarios?.nome ?? "");
      setEmailProprietario(contrato.imoveis?.proprietarios?.email ?? "");
    }
    setModalAssinatura(true);
  }

  function confirmarEnviarAssinatura() {
    const emailValido = (valor: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor.trim());
    if (!emailValido(emailProprietario)) {
      setErroModalAssinatura(`Informe um e-mail válido para ${assinaComoAdministradora ? "a imobiliária" : "o proprietário"}.`);
      return;
    }
    if (!emailValido(emailPessoa)) {
      setErroModalAssinatura("Informe um e-mail válido para o inquilino/comprador.");
      return;
    }
    setModalAssinatura(false);
    enviarAssinatura();
  }

  async function enviarAssinatura() {
    if (!gerado || !contrato) return;
    setAssinaturaPending(true);
    setError(null);
    try {
      const proprietario = contrato.imoveis?.proprietarios;
      const pessoa = contrato.pessoas;
      if (!proprietario) throw new Error("O imóvel deste contrato não tem proprietário cadastrado.");
      if (!pessoa) throw new Error("Este contrato não tem inquilino/comprador vinculado.");

      let pdfBase64: string;
      if (gerado.origem === "importado") {
        if (!gerado.arquivo_importado_drive_file_id) throw new Error("Nenhum arquivo importado encontrado.");
        const blob = await getDriveFileBlob(gerado.arquivo_importado_drive_file_id, gerado.arquivo_importado_drive_mime_type);
        pdfBase64 = await blobParaBase64(blob);
      } else {
        const letterheadDataUrl = await fetchLetterheadDataUrl();
        pdfBase64 = gerarContratoPdfBase64(conteudo, { letterheadDataUrl, cabecalho });
      }
      const fileName = `contrato${contrato.numero_contrato ? "-" + contrato.numero_contrato.replace("/", "-") : ""}.pdf`;

      const resultado = await enviarParaAssinatura(pdfBase64, fileName, [
        { nome: assinaComoAdministradora ? nomePrimeiroAssinante || "Imobiliária" : proprietario.nome, email: emailProprietario.trim() },
        { nome: pessoa.nome, email: emailPessoa.trim() },
      ]);

      const { data, error } = await supabase
        .from("contratos_gerados")
        .update({
          assinafy_document_id: resultado.documentId,
          assinafy_assignment_id: resultado.assignmentId,
          assinafy_status: resultado.status,
        })
        .eq("id", gerado.id)
        .select("*")
        .single<ContratoGerado>();
      if (error) throw new Error(error.message);
      setGerado(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao enviar para assinatura.");
    } finally {
      setAssinaturaPending(false);
    }
  }

  async function atualizarStatusAssinatura() {
    if (!gerado?.assinafy_document_id) return;
    setAssinaturaPending(true);
    setError(null);
    try {
      const status = await consultarStatusAssinatura(gerado.assinafy_document_id);
      const { data, error } = await supabase
        .from("contratos_gerados")
        .update({ assinafy_status: status.status, assinafy_resumo: status.resumo })
        .eq("id", gerado.id)
        .select("*")
        .single<ContratoGerado>();
      if (error) throw new Error(error.message);
      setGerado(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao consultar status.");
    } finally {
      setAssinaturaPending(false);
    }
  }

  async function baixarAssinado() {
    if (!gerado?.assinafy_document_id) return;
    setAssinaturaPending(true);
    setError(null);
    try {
      const fileName = `contrato${contrato?.numero_contrato ? "-" + contrato.numero_contrato.replace("/", "-") : ""}-assinado.pdf`;
      const blob = await obterDocumentoAssinado(gerado.assinafy_document_id, "certificated");
      await salvarArquivoNoDrive(blob, fileName);
      downloadBlob(blob, fileName);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao baixar documento assinado.");
    } finally {
      setAssinaturaPending(false);
    }
  }

  async function excluirDocumento() {
    if (!gerado) return;
    if (!confirmDeletion("Excluir o documento gerado deste contrato? Você poderá gerar ou importar um novo depois.")) return;
    setPending(true);
    setError(null);
    try {
      if (gerado.drive_file_id) await deleteDriveFile(gerado.drive_file_id, driveOptions().category);
      if (gerado.arquivo_importado_drive_file_id) await deleteDriveFile(gerado.arquivo_importado_drive_file_id, driveOptions().category);
      const { error } = await supabase.from("contratos_gerados").delete().eq("id", gerado.id);
      if (error) throw new Error(error.message);
      setGerado(null);
      setConteudo("");
      sessionStorage.removeItem(draftKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao excluir documento.");
    } finally {
      setPending(false);
    }
  }

  function driveOptions(): DriveUploadOptions {
    const owner = contrato?.imoveis?.proprietarios?.nome ?? "SEM PROPRIETARIO";
    const address = contrato?.imoveis ? enderecoImovel(contrato.imoveis) : "SEM ENDERECO";
    const number = contrato?.numero_contrato ?? "SEM NUMERO";
    const person = contrato?.pessoas?.nome ?? "SEM PESSOA";
    const year = contrato?.data_inicio?.slice(0, 4) ?? new Date().getFullYear().toString();
    if (contrato?.tipo === "venda") return { category: "contrato_venda", folders: [year, `${number} - ${person} - ${address}`] };
    if (contrato?.tipo === "administracao") return { category: "contrato_locacao", folders: ["IMOVEIS ADMINISTRADOS", owner, address, number] };
    return { category: "contrato_locacao", folders: ["LOCACOES AVULSAS", year, `${number} - ${person} - ${address}`] };
  }

  async function salvarArquivoNoDrive(blob: Blob, fileName: string) {
    if (!gerado) throw new Error("Gere o documento antes de salvá-lo.");
    const uploaded = await uploadDriveFile(new File([blob], fileName, { type: blob.type || "application/pdf" }), { ...driveOptions(), fileName });
    const { data, error } = await supabase.from("contratos_gerados").update({
      drive_file_id: uploaded.id, drive_file_name: uploaded.name, drive_mime_type: uploaded.mimeType, drive_file_size: Number(uploaded.size),
    }).eq("id", gerado.id).select("*").single<ContratoGerado>();
    if (error) { await deleteDriveFile(uploaded.id, driveOptions().category); throw new Error(error.message); }
    const previousId = gerado.drive_file_id;
    setGerado(data);
    if (previousId && previousId !== uploaded.id) await deleteDriveFile(previousId, driveOptions().category);
  }

  if (contrato === undefined || gerado === undefined) return <LoadingState />;
  if (contrato === null) return <p className="text-sm text-slate-500">Contrato não encontrado.</p>;

  const cabecalho: CabecalhoDocumento | undefined = gerado
    ? {
        numeroContrato: contrato.numero_contrato,
        data: gerado.created_at,
        tipoImovel: contrato.imoveis?.tipo_imovel ?? null,
      }
    : undefined;

  return (
    <div className="space-y-6">
      <PageHeader title={`Documento do contrato — ${enderecoImovel(contrato.imoveis!)}`} />

      {!gerado ? (
        <div className="grid gap-6 max-w-xl">
          {(contrato.tipo === "aluguel" || contrato.tipo === "administracao") && (
            <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="text-sm">
                <p className="text-slate-500">Tipo do contrato</p>
                <p className="font-semibold text-slate-900">{contrato.tipo === "administracao" ? "Administração (comissão mensal)" : "Aluguel (taxa única)"}</p>
              </div>
              <Button type="button" variant="secondary" onClick={() => { setErroTrocaTipo(null); setTrocaTipo(true); }}>
                Trocar para {contrato.tipo === "administracao" ? "aluguel" : "administração"}
              </Button>
            </Card>
          )}

          <Card className="p-6">
            {modelos.length === 0 ? (
              <p className="text-sm text-slate-500">
                Nenhum modelo de contrato cadastrado para o tipo "{contrato.tipo}". Cadastre um em Modelos de Contrato.
              </p>
            ) : (
              <div className="space-y-4">
                <Field label="Modelo de contrato" htmlFor="modelo_id">
                  <Select id="modelo_id" value={modeloId} onChange={(e) => setModeloId(e.target.value)}>
                    {modelos.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.nome}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Button type="button" onClick={gerarDocumento} disabled={pending}>
                  {pending ? "Gerando..." : "Gerar documento"}
                </Button>
              </div>
            )}
          </Card>

          <Card className="p-6">
            <h2 className="font-medium text-slate-900 mb-1">Ou importe um contrato já pronto</h2>
            <p className="text-sm text-slate-500 mb-3">
              Se o contrato já foi feito fora do sistema, envie o PDF pronto aqui para poder mandar direto para assinatura.
            </p>
            <label className="inline-block">
              <span className="cursor-pointer rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
                {importPending ? "Importando..." : "Selecionar PDF"}
              </span>
              <input
                type="file"
                accept="application/pdf"
                className="hidden"
                disabled={importPending}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) importarArquivo(file);
                }}
              />
            </label>
          </Card>

          {cadastros && <CadastroIncompletoAviso itens={cadastros} />}
          {error && <ErrorState message={error} />}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-3 print:hidden">
            {gerado.origem === "importado" ? (
              <>
                {gerado.arquivo_importado_drive_file_id && gerado.arquivo_importado_drive_file_name && (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => downloadDriveFile(gerado.arquivo_importado_drive_file_id!, gerado.arquivo_importado_drive_file_name!, gerado.arquivo_importado_drive_mime_type)}
                  >
                    Baixar arquivo importado
                  </Button>
                )}
                <label className="inline-block">
                  <span className="cursor-pointer rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
                    {importPending ? "Importando..." : "Substituir arquivo importado"}
                  </span>
                  <input
                    type="file"
                    accept="application/pdf"
                    className="hidden"
                    disabled={importPending}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) importarArquivo(file);
                    }}
                  />
                </label>
              </>
            ) : (
              <>
                <Button type="button" onClick={salvarAlteracoes} disabled={pending}>
                  {pending ? "Salvando..." : "Salvar alterações"}
                </Button>
                <Button type="button" variant="secondary" onClick={() => window.print()}>
                  Imprimir
                </Button>
                <Button type="button" variant="secondary" onClick={exportarPDF} disabled={exportando !== null}>
                  {exportando === "pdf" ? "Exportando..." : "Exportar PDF"}
                </Button>
                <Button type="button" variant="secondary" onClick={exportarWord} disabled={exportando !== null}>
                  {exportando === "docx" ? "Exportando..." : "Exportar Word"}
                </Button>
                {gerado.drive_file_id && gerado.drive_file_name && (
                  <Button type="button" variant="secondary" onClick={() => downloadDriveFile(gerado.drive_file_id!, gerado.drive_file_name!, gerado.drive_mime_type)}>
                    Baixar arquivo salvo
                  </Button>
                )}
              </>
            )}
            <Button type="button" variant="danger" onClick={excluirDocumento} disabled={pending}>
              Excluir documento
            </Button>
          </div>
          {error && <ErrorState message={error} />}

          <Card className="p-5 print:hidden">
            <h2 className="font-medium text-slate-900 mb-3">Assinatura digital</h2>
            {!gerado.assinafy_document_id ? (
              <div className="space-y-2">
                <p className="text-sm text-slate-500">
                  Envia este PDF para o proprietário e o inquilino/comprador assinarem digitalmente (via Assinafy).
                </p>
                <Button type="button" onClick={abrirModalAssinatura} disabled={assinaturaPending}>
                  {assinaturaPending ? "Enviando..." : "Enviar para assinatura"}
                </Button>
              </div>
            ) : (
              <div className="flex items-center justify-between text-sm">
                <div>
                  <Badge color={gerado.assinafy_status === "certificated" ? "green" : "yellow"}>
                    {STATUS_LABEL[gerado.assinafy_status ?? ""] ?? gerado.assinafy_status}
                  </Badge>
                  {gerado.assinafy_resumo && (
                    <span className="ml-2 text-slate-500">
                      {gerado.assinafy_resumo.completed_count} de {gerado.assinafy_resumo.signer_count} assinaram
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  <Button type="button" variant="secondary" onClick={atualizarStatusAssinatura} disabled={assinaturaPending}>
                    {assinaturaPending ? "Atualizando..." : "Atualizar status"}
                  </Button>
                  {gerado.assinafy_status === "certificated" && (
                    <Button type="button" variant="secondary" onClick={baixarAssinado} disabled={assinaturaPending}>
                      Baixar assinado
                    </Button>
                  )}
                </div>
              </div>
            )}
          </Card>

          <Modal open={modalAssinatura} title="Enviar para assinatura" onClose={() => setModalAssinatura(false)}>
            <div className="space-y-4">
              <p className="text-sm text-slate-500">
                Confira os e-mails que vão receber o documento para assinatura. Você pode alterá-los antes de enviar.
              </p>
              {assinaComoAdministradora && (
                <p className="text-sm text-slate-500">
                  Locação administrada: assina a imobiliária, por si e como procuradora do proprietário. O proprietário não recebe o documento.
                </p>
              )}
              <Field
                label={`${assinaComoAdministradora ? "Imobiliária (administradora)" : "Proprietário"} — ${nomePrimeiroAssinante}`}
                htmlFor="email_proprietario_assinatura"
              >
                <Input
                  id="email_proprietario_assinatura"
                  type="email"
                  value={emailProprietario}
                  onChange={(e) => setEmailProprietario(e.target.value)}
                  placeholder="email@exemplo.com"
                />
              </Field>
              <Field label={`Inquilino/Comprador — ${contrato.pessoas?.nome ?? ""}`} htmlFor="email_pessoa_assinatura">
                <Input
                  id="email_pessoa_assinatura"
                  type="email"
                  value={emailPessoa}
                  onChange={(e) => setEmailPessoa(e.target.value)}
                  placeholder="email@exemplo.com"
                />
              </Field>
              {erroModalAssinatura && <ErrorState message={erroModalAssinatura} />}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => setModalAssinatura(false)}>
                  Cancelar
                </Button>
                <Button type="button" onClick={confirmarEnviarAssinatura}>
                  Confirmar e enviar
                </Button>
              </div>
            </div>
          </Modal>

          {gerado.origem !== "importado" && (
            <>
              <div className="print:hidden">
                <p className="text-sm font-medium text-slate-700 mb-2">Editar conteúdo do contrato</p>
                <RichTextEditor value={conteudo} onChange={handleConteudoChange} placeholder="Digite o contrato aqui, do jeito que ficaria no Word." />
              </div>

              <div>
                <p className="text-sm font-medium text-slate-700 mb-2 print:hidden">Pré-visualização</p>
                <Card className="print:shadow-none print:border-none">
                  <DocumentoContratoView conteudo={conteudo} cabecalho={cabecalho} />
                </Card>
              </div>
            </>
          )}
        </>
      )}
      <Modal open={trocaTipo} title="Trocar o tipo do contrato" onClose={() => setTrocaTipo(false)}>
        <div className="space-y-3 text-sm text-slate-600">
          {contrato.tipo === "administracao" ? (
            <p>O contrato passa a ser de <b>aluguel (taxa única)</b>: os pagamentos mensais em aberto são apagados e fica só a cobrança da taxa no mês de início.</p>
          ) : (
            <p>O contrato passa a ser de <b>administração</b>: são criados os pagamentos de todos os meses, com a comissão de {contrato.imoveis?.proprietarios?.taxa_administracao ?? 10}% do proprietário.</p>
          )}
          <p>O tipo de operação do imóvel também é trocado. Datas, valor e inquilino continuam os mesmos.</p>
          <p className="text-xs text-slate-500">Não é possível trocar se o contrato já tiver pagamento quitado ou boleto emitido.</p>
          {erroTrocaTipo && <p className="rounded-lg bg-red-50 px-3 py-2 text-red-700">{erroTrocaTipo}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setTrocaTipo(false)}>Cancelar</Button>
            <Button type="button" onClick={trocarTipo} disabled={trocandoTipo}>{trocandoTipo ? "Trocando..." : "Confirmar troca"}</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

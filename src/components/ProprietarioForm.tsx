import { FormEvent, useState } from "react";
import { Card, Field, Input, Select, Textarea, Button, Label, ErrorState } from "@/components/ui";
import type { Proprietario } from "@/lib/types";
import { DocumentoInput } from "@/components/DocumentoInput";
import { applyFormValues, getDraftValue, upper, upperOrNull, useFormDraft, validateCPFCNPJ } from "@/lib/forms";
import { consultarCNPJ } from "@/lib/cnpj";
import { PhoneInput } from "@/components/PhoneInput";
import { EnderecoInputs, lerEndereco } from "@/components/EnderecoInputs";
import { montarEndereco } from "@/lib/cadastro";
import { PixInput } from "@/components/PixInput";
import { QualificacaoInputs } from "@/components/QualificacaoInputs";

export type ProprietarioPayload = Omit<Proprietario, "id" | "created_at" | "asaas_wallet_id">;

export function ProprietarioForm({
  onSubmit,
  defaultValues,
}: {
  onSubmit: (data: ProprietarioPayload) => Promise<void>;
  defaultValues?: Partial<Proprietario>;
}) {
  const draftId = `proprietario:${defaultValues?.id ?? "novo"}`;
  const [tipoPessoa, setTipoPessoa] = useState<Proprietario["tipo_pessoa"]>(() => getDraftValue(draftId, "tipo_pessoa_radio", defaultValues?.tipo_pessoa ?? "fisica"));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { formRef, saveDraft, clearDraft } = useFormDraft(draftId);

  async function handleCNPJLookup(cnpj: string) {
    applyFormValues(formRef.current, await consultarCNPJ(cnpj));
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const formData = new FormData(e.currentTarget);
    try {
      // Pode salvar incompleto; só valida o CPF/CNPJ que foi digitado. Os documentos exigem o cadastro completo.
      const documento = String(formData.get("cpf_cnpj") ?? "");
      if (documento && !validateCPFCNPJ(documento, tipoPessoa)) {
        throw new Error(`${tipoPessoa === "juridica" ? "CNPJ" : "CPF"} inválido.`);
      }
      const representanteCpf = String(formData.get("representante_cpf") ?? "");
      if (tipoPessoa === "juridica" && representanteCpf && !validateCPFCNPJ(representanteCpf, "fisica")) {
        throw new Error("CPF do representante inválido.");
      }
      const endereco = lerEndereco(formData, upperOrNull);
      await onSubmit({
        nome: upper(formData.get("nome")),
        cpf_cnpj: (formData.get("cpf_cnpj") as string) || null,
        telefone: (formData.get("telefone") as string) || null,
        email: (formData.get("email") as string) || null,
        chave_pix: upperOrNull(formData.get("chave_pix")),
        tipo_chave_pix: formData.get("chave_pix") ? formData.get("tipo_chave_pix") as Proprietario["tipo_chave_pix"] : null,
        titular_conta: upperOrNull(formData.get("titular_conta")),
        observacoes: upperOrNull(formData.get("observacoes")),
        ...endereco,
        endereco: montarEndereco(endereco) || null,
        rg: tipoPessoa === "fisica" ? upperOrNull(formData.get("rg")) : null,
        nacionalidade: tipoPessoa === "fisica" ? upperOrNull(formData.get("nacionalidade")) : null,
        estado_civil: tipoPessoa === "fisica" ? (formData.get("estado_civil") as Proprietario["estado_civil"]) || null : null,
        profissao: tipoPessoa === "fisica" ? upperOrNull(formData.get("profissao")) : null,
        banco: upperOrNull(formData.get("banco")),
        agencia: upperOrNull(formData.get("agencia")),
        conta: upperOrNull(formData.get("conta")),
        tipo_conta: (formData.get("tipo_conta") as Proprietario["tipo_conta"]) || null,
        tipo_pessoa: tipoPessoa,
        representante_nome: tipoPessoa === "juridica" ? upperOrNull(formData.get("representante_nome")) : null,
        representante_cpf: tipoPessoa === "juridica" ? (formData.get("representante_cpf") as string) || null : null,
        representante_rg: tipoPessoa === "juridica" ? upperOrNull(formData.get("representante_rg")) : null,
        taxa_administracao: Number(formData.get("taxa_administracao")) || 10,
      });
      clearDraft();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao salvar.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Card className="p-6 max-w-xl">
      <form ref={formRef} onSubmit={handleSubmit} onInput={saveDraft} onChange={saveDraft} className="space-y-4">
        <Field label="Nome / Razão social" htmlFor="nome">
          <Input id="nome" name="nome" required defaultValue={defaultValues?.nome} />
        </Field>

        <div>
          <Label>Tipo de pessoa</Label>
          <div className="flex gap-4 mt-1">
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="radio"
                name="tipo_pessoa_radio"
                value="fisica"
                checked={tipoPessoa === "fisica"}
                onChange={() => setTipoPessoa("fisica")}
              />
              Pessoa física
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="radio"
                name="tipo_pessoa_radio"
                value="juridica"
                checked={tipoPessoa === "juridica"}
                onChange={() => setTipoPessoa("juridica")}
              />
              Pessoa jurídica
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <DocumentoInput required={false} id="cpf_cnpj" name="cpf_cnpj" tipo={tipoPessoa} defaultValue={defaultValues?.cpf_cnpj} draftId={draftId} onCNPJLookup={handleCNPJLookup} />
          {tipoPessoa === "fisica" && <Field label="RG" htmlFor="rg">
            <Input id="rg" name="rg" defaultValue={defaultValues?.rg ?? ""} />
          </Field>}
        </div>

        {tipoPessoa === "fisica" && (
          <QualificacaoInputs
            nacionalidade={defaultValues?.nacionalidade}
            estadoCivil={defaultValues?.estado_civil}
            profissao={defaultValues?.profissao}
          />
        )}

        {tipoPessoa === "juridica" && (
          <div className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
            <p className="text-xs font-medium text-slate-500 uppercase">Representante legal</p>
            <Field label="Nome do representante" htmlFor="representante_nome">
              <Input id="representante_nome" name="representante_nome" defaultValue={defaultValues?.representante_nome ?? ""} />
            </Field>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <DocumentoInput required={false} id="representante_cpf" name="representante_cpf" tipo="fisica" label="CPF do representante" defaultValue={defaultValues?.representante_cpf} draftId={draftId} />
              <Field label="RG do representante" htmlFor="representante_rg">
                <Input id="representante_rg" name="representante_rg" defaultValue={defaultValues?.representante_rg ?? ""} />
              </Field>
            </div>
          </div>
        )}

        <EnderecoInputs valores={defaultValues} enderecoAntigo={defaultValues?.endereco} />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <PhoneInput defaultValue={defaultValues?.telefone} />
          <Field label="E-mail" htmlFor="email">
            <Input id="email" name="email" type="email" defaultValue={defaultValues?.email ?? ""} />
          </Field>
        </div>

        <PixInput defaultValue={defaultValues?.chave_pix} defaultType={defaultValues?.tipo_chave_pix} draftId={draftId} />
        <Field label="Nome do titular da conta" htmlFor="titular_conta">
          <Input id="titular_conta" name="titular_conta" defaultValue={defaultValues?.titular_conta ?? ""} />
        </Field>

        <div className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50/40 p-4">
          <p className="text-xs font-medium text-slate-500 uppercase">Dados bancários (opcional, além do PIX)</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Banco" htmlFor="banco">
              <Input id="banco" name="banco" defaultValue={defaultValues?.banco ?? ""} />
            </Field>
            <Field label="Agência" htmlFor="agencia">
              <Input id="agencia" name="agencia" defaultValue={defaultValues?.agencia ?? ""} />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Conta" htmlFor="conta">
              <Input id="conta" name="conta" defaultValue={defaultValues?.conta ?? ""} />
            </Field>
            <Field label="Tipo de conta" htmlFor="tipo_conta">
              <Select id="tipo_conta" name="tipo_conta" defaultValue={defaultValues?.tipo_conta ?? ""}>
                <option value="">Selecione...</option>
                <option value="corrente">Corrente</option>
                <option value="poupanca">Poupança</option>
              </Select>
            </Field>
          </div>
        </div>

        <Field label="Taxa de administração (%)" htmlFor="taxa_administracao">
          <Input id="taxa_administracao" name="taxa_administracao" type="number" step="0.01" min="0.01" max="100" required defaultValue={defaultValues?.taxa_administracao ?? 10} />
          <p className="mt-1 text-xs text-slate-500">Vai para o contrato de administração e já vem preenchida nas locações de administração dos imóveis deste proprietário.</p>
        </Field>

        <Field label="Observações" htmlFor="observacoes">
          <Textarea id="observacoes" name="observacoes" rows={3} defaultValue={defaultValues?.observacoes ?? ""} />
        </Field>
        {error && <ErrorState message={error} />}
        <Button type="submit" disabled={pending}>{pending ? "Salvando..." : "Salvar"}</Button>
      </form>
    </Card>
  );
}

import { useRef, useState } from "react";
import { Field, Input } from "@/components/ui";
import { formatCEP, onlyDigits } from "@/lib/forms";
import type { EnderecoPartes } from "@/lib/cadastro";

/** Endereço em campos obrigatórios. Ao digitar o CEP, busca rua, bairro, cidade e UF no ViaCEP. */
export function EnderecoInputs({ valores, enderecoAntigo }: { valores?: Partial<EnderecoPartes>; enderecoAntigo?: string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const semPartes = !valores?.endereco_rua && !valores?.endereco_cep;

  function preencher(nome: keyof EnderecoPartes, valor: string | undefined) {
    const input = ref.current?.querySelector<HTMLInputElement>(`[name="${nome}"]`);
    if (!input || !valor) return;
    input.value = valor.toLocaleUpperCase("pt-BR");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  async function buscarCep(cep: string) {
    const digitos = onlyDigits(cep);
    if (digitos.length !== 8) return;
    setAviso("Buscando CEP...");
    try {
      const resposta = await fetch(`https://viacep.com.br/ws/${digitos}/json/`);
      const dados = await resposta.json();
      if (!resposta.ok || dados.erro) { setAviso("CEP não encontrado. Preencha o endereço à mão."); return; }
      preencher("endereco_rua", dados.logradouro);
      preencher("endereco_bairro", dados.bairro);
      preencher("endereco_cidade", dados.localidade);
      preencher("endereco_uf", dados.uf);
      setAviso(null);
      ref.current?.querySelector<HTMLInputElement>('[name="endereco_numero"]')?.focus();
    } catch {
      setAviso("Não foi possível consultar o CEP agora. Preencha o endereço à mão.");
    }
  }

  return (
    <div ref={ref} className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
      <p className="text-xs font-medium uppercase text-slate-500">Endereço</p>
      {semPartes && enderecoAntigo && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">Endereço cadastrado antes: <b>{enderecoAntigo}</b>. Passe para os campos abaixo.</p>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="CEP" htmlFor="endereco_cep">
          <Input id="endereco_cep" name="endereco_cep" required inputMode="numeric" maxLength={9} placeholder="00000-000" defaultValue={valores?.endereco_cep ? formatCEP(valores.endereco_cep) : ""}
            onInput={(e) => { e.currentTarget.value = formatCEP(e.currentTarget.value); }}
            onBlur={(e) => buscarCep(e.currentTarget.value)} />
        </Field>
        <div className="sm:col-span-2"><Field label="Rua / logradouro" htmlFor="endereco_rua"><Input id="endereco_rua" name="endereco_rua" required defaultValue={valores?.endereco_rua ?? ""} /></Field></div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Número" htmlFor="endereco_numero"><Input id="endereco_numero" name="endereco_numero" required placeholder="ou S/N" defaultValue={valores?.endereco_numero ?? ""} /></Field>
        <div className="sm:col-span-2"><Field label="Complemento (opcional)" htmlFor="endereco_complemento"><Input id="endereco_complemento" name="endereco_complemento" defaultValue={valores?.endereco_complemento ?? ""} /></Field></div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <div className="sm:col-span-2"><Field label="Bairro" htmlFor="endereco_bairro"><Input id="endereco_bairro" name="endereco_bairro" required defaultValue={valores?.endereco_bairro ?? ""} /></Field></div>
        <Field label="Cidade" htmlFor="endereco_cidade"><Input id="endereco_cidade" name="endereco_cidade" required defaultValue={valores?.endereco_cidade ?? ""} /></Field>
        <Field label="UF" htmlFor="endereco_uf"><Input id="endereco_uf" name="endereco_uf" required maxLength={2} defaultValue={valores?.endereco_uf ?? ""} /></Field>
      </div>
      {aviso && <p className="text-xs text-slate-500">{aviso}</p>}
    </div>
  );
}

/** Lê os campos do endereço do formulário e monta o payload (com o texto pronto em "endereco"). */
export function lerEndereco(formData: FormData, upperOrNull: (v: FormDataEntryValue | null) => string | null) {
  const partes: EnderecoPartes = {
    endereco_cep: onlyDigits(String(formData.get("endereco_cep") ?? "")) || null,
    endereco_rua: upperOrNull(formData.get("endereco_rua")),
    endereco_numero: upperOrNull(formData.get("endereco_numero")),
    endereco_complemento: upperOrNull(formData.get("endereco_complemento")),
    endereco_bairro: upperOrNull(formData.get("endereco_bairro")),
    endereco_cidade: upperOrNull(formData.get("endereco_cidade")),
    endereco_uf: upperOrNull(formData.get("endereco_uf")),
  };
  return partes;
}

import { Link } from "react-router-dom";
import { linkCadastro, type ItemIncompleto } from "@/lib/cadastro";

/** Lista quem está com cadastro incompleto, com link para completar. */
export function CadastroIncompletoAviso({ itens }: { itens: ItemIncompleto[] }) {
  return (
    <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800">
      <p className="font-semibold">Complete o cadastro antes de gerar o documento:</p>
      <ul className="mt-2 space-y-1">
        {itens.map((item) => (
          <li key={`${item.tipo}-${item.id}`}>
            <Link to={linkCadastro(item)} target="_blank" className="font-semibold underline">{item.nome || "(sem nome)"}</Link>
            {" "}({item.papel}): falta {item.faltando.join(", ")}.
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-red-700">O link abre o cadastro em outra aba. Depois de salvar, gere de novo.</p>
    </div>
  );
}

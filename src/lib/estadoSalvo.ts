import { useEffect, useState } from "react";

const PREFIXO = "imobiliaria:filtro:";

/**
 * Igual ao useState, mas guarda o valor nesta aba do navegador (sessionStorage).
 * Usado nos filtros e buscas das listas: ao sair da lista e voltar, a pesquisa continua lá.
 * Fechar a aba limpa tudo.
 */
export function useEstadoSalvo<T>(chave: string, inicial: T | (() => T)) {
  const [valor, setValor] = useState<T>(() => {
    try {
      const salvo = sessionStorage.getItem(PREFIXO + chave);
      if (salvo !== null) return JSON.parse(salvo) as T;
    } catch {
      // valor salvo inválido: usa o inicial
    }
    return typeof inicial === "function" ? (inicial as () => T)() : inicial;
  });

  useEffect(() => {
    try {
      sessionStorage.setItem(PREFIXO + chave, JSON.stringify(valor));
    } catch {
      // armazenamento cheio ou bloqueado: segue sem guardar
    }
  }, [chave, valor]);

  return [valor, setValor] as const;
}

import { beforeEach, describe, expect, it, vi } from "vitest";

const { upload, remove } = vi.hoisted(() => ({ upload: vi.fn(), remove: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: { storage: { from: () => ({ upload, remove }) } } }));

import { deleteDriveFile, idDoWord, uploadDocumentoGerado, uploadDriveFile } from "./googleDrive";

const pdf = () => new File(["x"], "ADT-0008-2026 - ADITIVO.pdf", { type: "application/pdf" });
const opcoes = { category: "aditivo" as const, folders: ["2026"], fileName: "ADT-0008-2026 - ADITIVO.pdf" };

describe("documento gerado com Word junto", () => {
  beforeEach(() => {
    upload.mockReset().mockResolvedValue({ error: null });
    remove.mockReset().mockResolvedValue({ error: null });
  });

  it("guarda o Word no mesmo caminho do PDF e apaga os dois juntos", async () => {
    const r = await uploadDocumentoGerado(pdf(), new Blob(["w"]), opcoes);
    const [docx, arquivo] = upload.mock.calls.map((c) => c[0] as string);
    expect(r.id).toBe(`sb:${arquivo}`);
    expect(r.name).toBe("ADT-0008-2026 - ADITIVO.pdf");
    expect(idDoWord(r.id)).toBe(`sb:${docx}`);
    await deleteDriveFile(r.id);
    expect(remove).toHaveBeenCalledWith([arquivo, docx]);
  });

  it("salva só o PDF quando o Word falha", async () => {
    upload.mockResolvedValueOnce({ error: { message: "falhou" } });
    expect(idDoWord((await uploadDocumentoGerado(pdf(), new Blob(["w"]), opcoes)).id)).toBeNull();
  });

  it("não deixa Word solto quando o PDF falha", async () => {
    upload.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { message: "falhou" } });
    await expect(uploadDocumentoGerado(pdf(), new Blob(["w"]), opcoes)).rejects.toThrow("falhou");
    expect(remove).toHaveBeenCalledWith([upload.mock.calls[0][0]]);
  });

  it("arquivos anexados ou antigos não têm Word", async () => {
    const r = await uploadDriveFile(pdf(), opcoes);
    expect(idDoWord(r.id)).toBeNull();
    expect(idDoWord("1AbCdEf")).toBeNull();
    await deleteDriveFile(r.id);
    expect(remove).toHaveBeenCalledWith([r.id.slice(3)]);
  });
});

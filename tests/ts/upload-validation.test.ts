import { describe, expect, it } from "vitest";
import { sanitiseFileName, validateUpload } from "@/lib/server/upload-validation";

const XLSX = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);

function form(fields: Record<string, string>, file?: File) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  if (file) f.set("file", file);
  return f;
}
const ok = { market: "AU", documentType: "STTM_VF", description: "Updated STTM" };

describe("upload validation", () => {
  it("accepts a valid workbook", async () => {
    const u = await validateUpload(form(ok, new File([XLSX], "STTM_AU_VF.xlsx")), 25);
    expect(u.fileName).toBe("STTM_AU_VF.xlsx");
    expect(u.sourceSystem).toBe("VF");
  });

  it("rejects a file whose content does not match its extension", async () => {
    await expect(validateUpload(form(ok, new File(["hello"], "fake.xlsx")), 25)).rejects.toThrow(/does not match/);
  });

  it("rejects unsupported types, oversize files and bad fields", async () => {
    await expect(validateUpload(form(ok, new File([XLSX], "run.exe")), 25)).rejects.toThrow(/Unsupported/);
    await expect(validateUpload(form(ok, new File([new Uint8Array(2 * 1024 * 1024)], "big.xlsx")), 1)).rejects.toThrow(/MB/);
    await expect(validateUpload(form({ ...ok, market: "XX" }, new File([XLSX], "a.xlsx")), 25)).rejects.toThrow(/country/);
    await expect(validateUpload(form({ ...ok, description: "" }, new File([XLSX], "a.xlsx")), 25)).rejects.toThrow(/description/);
  });

  it("strips paths and odd characters from file names", () => {
    expect(sanitiseFileName("../../etc/pass<wd>.xlsx")).toBe("pass_wd_.xlsx");
  });
});

export const BLOB_TO_BASE64_HELPER =
  `async function __toB64(blob) {` +
  ` if (!blob || typeof blob.arrayBuffer !== "function") return blob;` +
  ` const __max = 10 * 1024 * 1024;` +
  ` if (typeof blob.size === "number" && blob.size > __max) throw new Error("Blob size exceeds 10 MiB limit");` +
  ` const bytes = new Uint8Array(await blob.arrayBuffer());` +
  ` if (bytes.byteLength > __max) throw new Error("Blob size exceeds 10 MiB limit");` +
  ` let bin = "";` +
  ` const chunk = 0x8000;` +
  ` for (let i = 0; i < bytes.length; i += chunk) {` +
  `   bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));` +
  ` }` +
  ` return { name: typeof blob.name === "string" ? blob.name : undefined, mimeType: blob.type || "application/octet-stream", size: bytes.length, base64: btoa(bin) };` +
  `}`;

export function directCall(expr: string): string {
  return `const __params = Array.isArray(__CLI__.args?.params) ? __CLI__.args.params : []; return await ${expr}(...__params);`;
}

export function blobCall(expr: string): string {
  return `${BLOB_TO_BASE64_HELPER} const __params = Array.isArray(__CLI__.args?.params) ? __CLI__.args.params : []; return await __toB64(await ${expr}(...__params));`;
}

export function sourceBlobCall(expr: string): string {
  return (
    `${BLOB_TO_BASE64_HELPER}` +
    ` const __params = Array.isArray(__CLI__.args?.params) ? __CLI__.args.params : [];` +
    ` const __res = await ${expr}(...__params);` +
    ` if (__res && typeof __res === "object" && __res.ok === true && __res.value && typeof __res.value.arrayBuffer === "function") {` +
    `   return { ok: true, value: await __toB64(__res.value) };` +
    ` }` +
    ` return __res;`
  );
}

export function polygonCall(expr: string, polyIndex: number): string {
  return (
    `const __params = Array.isArray(__CLI__.args?.params) ? __CLI__.args.params.slice() : [];` +
    ` const __raw = __params[${polyIndex}];` +
    ` if (Array.isArray(__raw) && eda.pcb_MathPolygon && typeof eda.pcb_MathPolygon.createPolygon === "function") {` +
    `   __params[${polyIndex}] = eda.pcb_MathPolygon.createPolygon(__raw);` +
    ` } else if (__raw && typeof __raw === "object" && !Array.isArray(__raw) && typeof __raw.getSource !== "function" && Array.isArray(__raw.polygon) && eda.pcb_MathPolygon && typeof eda.pcb_MathPolygon.createPolygon === "function") {` +
    `   __params[${polyIndex}] = eda.pcb_MathPolygon.createPolygon(__raw.polygon);` +
    ` }` +
    ` return await ${expr}(...__params);`
  );
}

export function complexPolygonCall(expr: string, polyIndex: number): string {
  return (
    `const __params = Array.isArray(__CLI__.args?.params) ? __CLI__.args.params.slice() : [];` +
    ` const __raw = __params[${polyIndex}];` +
    ` const __mp = eda.pcb_MathPolygon;` +
    ` if (__mp) {` +
    `   if (Array.isArray(__raw)) {` +
    `     if (typeof __mp.createComplexPolygon === "function") __params[${polyIndex}] = __mp.createComplexPolygon(__raw);` +
    `     else if (!Array.isArray(__raw[0]) && typeof __mp.createPolygon === "function") __params[${polyIndex}] = __mp.createPolygon(__raw);` +
    `   } else if (__raw && typeof __raw === "object" && typeof __raw.getSource !== "function" && Array.isArray(__raw.polygon)) {` +
    `     if (typeof __mp.createComplexPolygon === "function") __params[${polyIndex}] = __mp.createComplexPolygon(__raw.polygon);` +
    `     else if (!Array.isArray(__raw.polygon[0]) && typeof __mp.createPolygon === "function") __params[${polyIndex}] = __mp.createPolygon(__raw.polygon);` +
    `   }` +
    ` }` +
    ` return await ${expr}(...__params);`
  );
}

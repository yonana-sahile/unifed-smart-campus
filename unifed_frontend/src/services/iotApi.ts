import { api } from "./api";

export async function iot<T = any>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await api.request({ url: `/iot/universal${path}`, method, data: body });
  const data: any = res.data;
  return (data?.results ?? data) as T;
}

export const streamSrc = (path: string) => path;
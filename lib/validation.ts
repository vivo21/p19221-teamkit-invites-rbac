import { z } from "zod";
import { ApiError } from "./api";

/** 请求体校验集中在这一层：错误一律 422，错误码 BAD_PAYLOAD，并把字段名带回去。 */
// 用 ZodTypeAny + z.infer 取「输出」类型：写成 ZodType<T> 会把 .default() 的字段推成可选。
function parse<S extends z.ZodTypeAny>(schema: S, value: unknown): z.infer<S> {
  const r = schema.safeParse(value);
  if (!r.success) {
    const first = r.error.issues[0];
    throw new ApiError(422, "BAD_PAYLOAD", `字段 ${first?.path.join(".") ?? "body"} 不合法`);
  }
  return r.data as z.infer<S>;
}

const emailSchema = z
  .string()
  .trim()
  .min(3)
  .max(254)
  .regex(/^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/, "邮箱格式不合法");

export const inviteBody = z.object({
  email: emailSchema,
  role: z.enum(["admin", "member", "viewer"]).default("member"),
});

export const acceptBody = z.object({
  token: z.string().min(16).max(200),
});

export const roleBody = z.object({
  role: z.enum(["owner", "admin", "member", "viewer"]),
});

export function parseInvite(value: unknown) {
  return parse(inviteBody, value);
}
export function parseAccept(value: unknown) {
  return parse(acceptBody, value);
}
export function parseRole(value: unknown) {
  return parse(roleBody, value);
}

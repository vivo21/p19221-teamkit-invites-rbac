/** 时间接缝：服务层不直接调 Date，方便在测试里推进时间（题包里也可直接改库里的 expires_at）。 */
export function now(): Date {
  return new Date();
}

export const INVITE_TTL_HOURS = 72;

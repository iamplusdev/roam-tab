/** 可预期的业务/请求错误：由全局错误处理器转换为 { error } 响应 */
export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

declare module "qz-tray" {
  const qz: {
    websocket: {
      isActive(): boolean;
      connect(options?: { retries?: number; delay?: number; host?: string[] }): Promise<void>;
      disconnect(): Promise<void>;
    };
    printers: {
      find(query?: string): Promise<string | string[]>;
      getDefault(): Promise<string | null>;
    };
    configs: {
      create(printer: string, options?: Record<string, unknown>): unknown;
    };
    security: {
      setCertificatePromise(fn: (resolve: (value: string) => void, reject: (reason?: unknown) => void) => void): void;
      setSignatureAlgorithm(alg: string): void;
      setSignaturePromise(fn: (toSign: string) => (resolve: (value: string) => void, reject: (reason?: unknown) => void) => void): void;
    };
    print(config: unknown, data: Array<{ type: string; format: string; data: string }>): Promise<void>;
  };
  export default qz;
}

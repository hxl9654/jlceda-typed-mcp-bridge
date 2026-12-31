import type { AdapterMode, CapabilityId, CommitUnknownResult } from "@jlceda-typed-mcp/core";

export interface AdapterCallOptions {
  readonly session?: string;
  readonly timeoutMs?: number;
  readonly mutating?: boolean;
  readonly requireUserSession?: boolean;
}

export interface AdapterOk<T = unknown> {
  readonly ok: true;
  readonly data: T;
}

export interface AdapterFailure {
  readonly ok: false;
  readonly code:
    | "capability_disabled"
    | "preview_disabled"
    | "cli_only_in_ext_mode"
    | "unknown_surface"
    | "session_not_user"
    | "session_check_failed"
    | "upstream_error"
    | "commit_unknown";
  readonly message: string;
  readonly capability?: CapabilityId;
  readonly commitUnknown?: true;
  readonly readbackRequired?: true;
  readonly details?: Record<string, unknown>;
}

export type AdapterResult<T = unknown> = AdapterOk<T> | AdapterFailure | CommitUnknownResult;

export interface EdaAdapter {
  readonly mode: AdapterMode;
  callMetaTool<T = unknown>(
    name: "lceda-pro.help" | "lceda-pro.discover",
    args: Record<string, unknown>,
    options?: AdapterCallOptions,
  ): Promise<AdapterResult<T>>;
  callCli<T = unknown>(
    subcommandPath: string,
    input?: Record<string, unknown>,
    options?: AdapterCallOptions,
  ): Promise<AdapterResult<T>>;
  invokeEda<T = unknown>(
    namespace: string,
    method: string,
    args: Record<string, unknown>,
    options?: AdapterCallOptions,
  ): Promise<AdapterResult<T>>;
  invokeRawJs?<T = unknown>(
    code: string,
    args: Record<string, unknown>,
    options?: AdapterCallOptions,
  ): Promise<AdapterResult<T>>;
  close(): Promise<void>;
}

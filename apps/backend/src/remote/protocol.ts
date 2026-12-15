import { CHAT_REMOTE_REQUEST_MAX_BYTES } from "@betterc0de/schema/chat-attachment"
import {
  REMOTE_API_VERSION,
  REMOTE_FEATURES,
  REMOTE_MIN_CLIENT_VERSION,
  remoteProtocolSchema,
  type RemoteAccessLevel,
  type RemoteProtocol,
} from "@betterc0de/schema/remote-protocol"
import { readBackendVersion } from "../version"

/** Default API limit, including attachment requests from paired devices. */
export const API_BODY_LIMIT_BYTES = CHAT_REMOTE_REQUEST_MAX_BYTES

/** Everything this desktop implements beyond `REMOTE_API_VERSION`'s baseline. */
const FEATURES: readonly string[] = [
  REMOTE_FEATURES.threadsGet,
  REMOTE_FEATURES.workspaceWriteIfMatch,
  REMOTE_FEATURES.threadsRename,
  REMOTE_FEATURES.preparedTurns,
  REMOTE_FEATURES.terminal,
]

const backendVersion = readBackendVersion()

/**
 * What an unauthenticated caller may learn: enough to decide whether its app
 * can pair with this desktop at all, nothing that fingerprints the install.
 */
export function publicRemoteProtocol(): RemoteProtocol {
  return {
    apiVersion: REMOTE_API_VERSION,
    minClientVersion: REMOTE_MIN_CLIENT_VERSION,
  }
}

export interface RemoteProtocolInputs {
  /** Effective for this request or connection (plaintext downgrades included). */
  readonly accessLevel: RemoteAccessLevel
  /** `remote_access_allow_terminal` on the desktop. */
  readonly terminalAllowed: boolean
}

/**
 * The full protocol block for an authenticated caller. It is parsed through
 * the shared schema so the desktop can never advertise a shape the phone's
 * parser rejects.
 */
export function describeRemoteProtocol({
  accessLevel,
  terminalAllowed,
}: RemoteProtocolInputs): RemoteProtocol {
  return remoteProtocolSchema.parse({
    ...publicRemoteProtocol(),
    backendVersion,
    capabilities: {
      accessLevel,
      terminalGranted: terminalAllowed && accessLevel === "full",
      maxRequestBytes: API_BODY_LIMIT_BYTES,
      features: [...FEATURES],
    },
  })
}

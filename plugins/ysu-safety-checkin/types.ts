export interface SafetyGridItem {
  readonly id: number
  readonly name: string
  readonly done: boolean
  readonly hasIssue: boolean
  readonly issueDetail: string
  readonly userName: string
  readonly submittedAt: string
  readonly photos: readonly string[]
}

export interface SafetyCheckinCredentials {
  readonly username: string
  readonly password: string
  readonly gridId: string
}

export interface SafetyCheckinCoordinates {
  readonly latitude: string
  readonly longitude: string
}

export interface SafetyCheckinSubmitPayload {
  readonly gridId: number
  readonly latitude: string
  readonly longitude: string
  readonly hasIssue: boolean
  readonly issueDetail: string
  readonly photos: readonly File[]
}

export interface SafetyCheckinSubmitResult {
  readonly status: "ok" | "error"
  readonly msg: string
}

export type SafetyCheckinErrorKind =
  | "not_configured"
  | "auth_failed"
  | "csrf_missing"
  | "invalid_response"
  | "submit_failed"
  | "network"

export interface SafetyCheckinFailure {
  readonly kind: SafetyCheckinErrorKind
  readonly message: string
}

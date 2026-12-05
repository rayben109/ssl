/** Result returned by dashboard server actions and shown as a toast. */
export type ActionState = { ok: boolean; message: string } | null

export type FormAction = (prev: ActionState, form: FormData) => Promise<ActionState>
export type IdAction = (id: string) => Promise<ActionState>
export type PlainAction = () => Promise<ActionState>

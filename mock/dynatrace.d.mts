export function createMock(): (method: string, href: string, authorization: string | undefined, body: unknown, accept?: string) => { status: number; body: unknown; type?: string };

import { handleDeleteTokens, handleGetTokens, handlePostTokens } from "./handler";

export async function GET(req: Request) { return handleGetTokens(req); }
export async function POST(req: Request) { return handlePostTokens(req); }
export async function DELETE(req: Request) { return handleDeleteTokens(req); }

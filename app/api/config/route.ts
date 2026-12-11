import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleDeleteConfig, handleGetConfig, handlePostConfig } from "./handler";

export async function GET() { return handleGetConfig(); }
export async function POST(req: MsoRequest) { return handlePostConfig(req); }
export async function DELETE(req: MsoRequest) { return handleDeleteConfig(req); }

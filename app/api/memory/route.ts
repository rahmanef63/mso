import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleDeleteMemory, handleGetMemory, handlePostMemory } from "./handler";

export async function GET() { return handleGetMemory(); }
export async function POST(req: MsoRequest) { return handlePostMemory(req); }
export async function DELETE(req: MsoRequest) { return handleDeleteMemory(req); }

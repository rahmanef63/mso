import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetSetup, handleOptionsSetup, handlePostSetup } from "./handler";

export function GET() { return handleGetSetup(); }
export function OPTIONS(req: MsoRequest) { return handleOptionsSetup(req); }
export async function POST(req: MsoRequest) { return handlePostSetup(req); }

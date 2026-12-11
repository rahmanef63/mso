import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleDeleteThreads, handleGetThreads, handlePatchThreads, handlePostThreads } from "./handler";

export async function GET(req: MsoRequest) { return handleGetThreads(req); }
export async function POST(req: MsoRequest) { return handlePostThreads(req); }
export async function DELETE(req: MsoRequest) { return handleDeleteThreads(req); }
export async function PATCH(req: MsoRequest) { return handlePatchThreads(req); }

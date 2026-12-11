import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleGetInfraProviders, handlePostInfraProviders, handleDeleteInfraProviders } from "./handler";

export const GET = (req: MsoRequest) => handleGetInfraProviders(req);
export const POST = (req: MsoRequest) => handlePostInfraProviders(req);
export const DELETE = (req: MsoRequest) => handleDeleteInfraProviders(req);

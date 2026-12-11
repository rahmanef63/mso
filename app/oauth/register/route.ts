import { handleOptionsRegister, handlePostRegister } from "./handler";

export async function OPTIONS() {
  return handleOptionsRegister();
}

export async function POST(req: Request) {
  return handlePostRegister(req);
}

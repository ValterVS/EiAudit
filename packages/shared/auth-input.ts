import { z } from "zod";

const email = z.email("Informe um e-mail válido.").max(254, "O e-mail deve ter até 254 caracteres.");
const password = z.string().min(12, "Use pelo menos 12 caracteres.").max(128, "Use até 128 caracteres.");

export const signInSchema = z.object({ email, password });
export const signUpSchema = signInSchema.extend({
  name: z.string().trim().min(2, "Informe seu nome.").max(80, "Use até 80 caracteres."),
});

// No front da sua aplicação, com o SDK de navegador (front/javascript).
import { ZeroDLQNavegador } from "zerodlq-web";

export function criarCliente(
  // https://REGIAO-SEU-PROJETO.cloudfunctions.net/zerodlqFalhas
  url: string,
  // Firebase Auth: () => getAuth().currentUser?.getIdToken()
  idToken: () => Promise<string> | undefined,
  // App Check, se exigido: async () => (await getToken(appCheck)).token
  tokenAppCheck?: () => Promise<string>,
): ZeroDLQNavegador {
  return new ZeroDLQNavegador({
    url,
    cabecalhos: async () => ({
      Authorization: `Bearer ${await idToken()}`,
      ...(tokenAppCheck && { "X-Firebase-AppCheck": await tokenAppCheck() }),
    }),
  });
}

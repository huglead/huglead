import { isOwnInstallation } from "@huglead/shared/utils";
import { clientEnv } from "../env/client";

export const isSelfHosted = !isOwnInstallation(clientEnv.NEXT_PUBLIC_APP_URL);

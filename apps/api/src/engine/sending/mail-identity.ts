import { isMailboxHost, isOnDomain } from "@huglead/shared/utils";

function withoutBrackets(value: string): string {
  return value.trim().replaceAll(/^<|>$/gu, "");
}

export function bareMessageId(messageId: string): string {
  return withoutBrackets(messageId);
}

export function messageIdForms(messageId: string | null): string[] {
  if (messageId === null) {
    return [];
  }

  const bareId = bareMessageId(messageId);
  return [bareId, `<${bareId}>`];
}

export function addressKey(address: string): string {
  return withoutBrackets(address).toLowerCase();
}

export function isSameAddress(left: string, right: string): boolean {
  return addressKey(left) === addressKey(right);
}

function hostOf(address: string): string {
  const key = addressKey(address);
  return key.slice(key.lastIndexOf("@") + 1);
}

export function isSameCompany(left: string, right: string): boolean {
  const [one, other] = [hostOf(left), hostOf(right)];
  return !isMailboxHost(one) && (isOnDomain(one, other) || isOnDomain(other, one));
}

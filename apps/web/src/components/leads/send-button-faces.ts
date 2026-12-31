import {
  ChatBubbleBottomCenterTextIcon,
  EnvelopeIcon,
  UserPlusIcon,
} from "@heroicons/react/24/outline";
import type { SendingPress } from "../../lib/sending-lines";

interface SendButtonFace {
  icon: typeof EnvelopeIcon;
  label: string;
}

export const sendButtonFaces: Readonly<Record<SendingPress, SendButtonFace>> = {
  direct: { icon: ChatBubbleBottomCenterTextIcon, label: "Send message" },
  email: { icon: EnvelopeIcon, label: "Send email" },
  reply: { icon: ChatBubbleBottomCenterTextIcon, label: "Post comment" },
  request: { icon: UserPlusIcon, label: "Send connection request" },
};

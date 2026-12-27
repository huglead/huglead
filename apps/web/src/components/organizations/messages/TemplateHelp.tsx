import { templateVariables } from "@huglead/shared/constants";
import { templateToken } from "@huglead/shared/utils";
import { InfoHint } from "@huglead/ui";
import { templateVariableLabels } from "../../../lib/template-labels";

export function TemplateHelp() {
  return (
    <InfoHint about="Your template">
      <p>Variables are filled in for each lead:</p>
      <ul>
        {templateVariables.map((variable) => (
          <li key={variable}>
            <code>{templateToken(variable)}</code> {templateVariableLabels[variable]}
          </li>
        ))}
      </ul>
      <p>
        If a detail is unknown, the lead gets no message. Add a fallback after a bar to send it
        anyway.
      </p>
      <p>
        <code>{"Hi {first_name|there},"}</code>
        <br />
        becomes “Hi Anna,” or “Hi there,”.
      </p>
    </InfoHint>
  );
}

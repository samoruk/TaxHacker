"use client"

import { DEFAULT_ANTHROPIC_MODEL, LLM_PROVIDERS, LLMProvider } from "@/ai/llm-defaults"
import { fieldsToJsonSchema } from "@/ai/schema"
import { saveSettingsAction } from "@/app/(app)/settings/actions"
import { FormError } from "@/components/forms/error"
import { FormInput, FormSelect, FormTextarea } from "@/components/forms/simple"
import { Button } from "@/components/ui/button"
import { Card, CardTitle } from "@/components/ui/card"
import { DATE_ORDER_LABELS, DATE_ORDERS, parseDateOrder } from "@/lib/dates/check-issued-at"
import { Field } from "@prisma/client"
import { CircleCheckBig, Edit } from "lucide-react"
import Link from "next/link"
import { ReactNode, useActionState } from "react"

export type ApiKeyStatus = "saved" | "env" | "none"

const DATE_ORDER_ITEMS = DATE_ORDERS.map((order) => ({ code: order, name: capitalize(DATE_ORDER_LABELS[order]) }))

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

const API_KEY_STATUS_TEXT: Record<ApiKeyStatus, string> = {
  saved: "configured (saved key)",
  env: "configured on the server (environment variable)",
  none: "not configured",
}

function ApiKeyInput({
  title,
  name,
  status,
  children,
}: {
  title: string
  name: string
  status: ApiKeyStatus
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1">
      <FormInput
        title={`${title}: ${API_KEY_STATUS_TEXT[status]}`}
        name={name}
        autoComplete="off"
        spellCheck={false}
        placeholder={status === "saved" ? "Leave empty to keep the saved key" : "Paste a key to save it"}
      />
      <small className="text-muted-foreground">{children}</small>
      {status === "saved" && (
        <label className="flex flex-row items-center gap-2 text-sm">
          <input type="checkbox" name={`clear_${name}`} />
          Clear the saved key
        </label>
      )}
    </div>
  )
}

export default function LLMSettingsForm({
  settings,
  apiKeys,
  fields,
  provider,
  showApiKey = true,
}: {
  settings: Record<string, string>
  apiKeys: Record<LLMProvider, ApiKeyStatus>
  fields: Field[]
  provider: LLMProvider
  showApiKey?: boolean
}) {
  const [saveState, saveAction, pending] = useActionState(saveSettingsAction, null)

  return (
    <>
      <form action={saveAction} className="space-y-4">
        {showApiKey && (
          <>
            <FormSelect title="LLM Provider" name="llm_provider" items={LLM_PROVIDERS} defaultValue={provider} />

            <ApiKeyInput title="OpenAI API Key" name="openai_api_key" status={apiKeys.openai}>
              Get your API key from{" "}
              <a
                href="https://platform.openai.com/settings/organization/api-keys"
                target="_blank"
                className="underline"
              >
                OpenAI Platform Console
              </a>
            </ApiKeyInput>

            <ApiKeyInput title="Anthropic API Key" name="anthropic_api_key" status={apiKeys.anthropic}>
              Get your API key from{" "}
              <a href="https://console.anthropic.com/settings/keys" target="_blank" className="underline">
                Anthropic Console
              </a>
            </ApiKeyInput>

            <FormInput
              title="Anthropic Model"
              name="anthropic_model"
              defaultValue={settings.anthropic_model}
              placeholder={DEFAULT_ANTHROPIC_MODEL}
            />

            <small className="text-muted-foreground">Leave empty to use {DEFAULT_ANTHROPIC_MODEL}.</small>
          </>
        )}

        <div className="flex flex-col gap-1">
          <FormSelect
            title="Receipt date order"
            name="receipt_date_order"
            items={DATE_ORDER_ITEMS}
            defaultValue={parseDateOrder(settings.receipt_date_order)}
          />
          <small className="text-muted-foreground">
            How dates are printed on your receipts. The analysis returns ISO dates and flags dates that look wrong.
          </small>
        </div>

        <FormTextarea
          title="Prompt for File Analysis Form"
          name="prompt_analyse_new_file"
          defaultValue={settings.prompt_analyse_new_file}
          className="h-96"
        />

        <div className="flex flex-row items-center gap-4">
          <Button type="submit" disabled={pending}>
            {pending ? "Saving..." : "Save Settings"}
          </Button>
          {saveState?.success && (
            <p className="text-green-500 flex flex-row items-center gap-2">
              <CircleCheckBig />
              Saved!
            </p>
          )}
        </div>

        {saveState?.error && <FormError>{saveState.error}</FormError>}
      </form>

      <Card className="flex flex-col gap-4 p-4 bg-accent mt-20">
        <CardTitle className="flex flex-row justify-between items-center gap-2">
          <span className="text-md font-medium">
            Current JSON Schema for{" "}
            <a
              href="https://platform.openai.com/docs/guides/structured-outputs?api-mode=responses&lang=javascript"
              target="_blank"
              className="underline"
            >
              structured output
            </a>
          </span>
          <Link
            href="/settings/fields"
            className="text-xs underline inline-flex flex-row items-center gap-1 text-muted-foreground"
          >
            <Edit className="w-4 h-4" /> Edit Fields
          </Link>
        </CardTitle>
        <pre className="text-xs overflow-hidden text-ellipsis">
          {JSON.stringify(fieldsToJsonSchema(fields), null, 2)}
        </pre>
      </Card>
    </>
  )
}

import { NextResponse } from 'next/server'
import { SESClient, DescribeConfigurationSetCommand } from '@aws-sdk/client-ses'

export async function GET() {
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || ''
  const configSet = process.env.AWS_SES_CONFIGURATION_SET || ''
  const region = process.env.AWS_SES_REGION || ''
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY

  const result = {
    baseUrl,
    baseUrlOk: !!baseUrl,
    pixelReachable: false,
    sesEnvOk: !!(region && accessKeyId && secretAccessKey),
    sesConfigSetOk: false,
    webhookEndpoint: baseUrl ? `${baseUrl}/api/ses/notify` : null,
  }

  // Pixel reachability (dry run to avoid writes)
  if (baseUrl) {
    try {
      const u = `${baseUrl.replace(/\/$/, '')}/api/trk/open?emailId=_health&dryRun=1`
      const r = await fetch(u, { method: 'GET' })
      result.pixelReachable = r.ok
    } catch {
      result.pixelReachable = false
    }
  }

  // SES configuration set check only (no event destination listing to avoid SDK version issues)
  if (result.sesEnvOk && configSet) {
    try {
      const client = new SESClient({ region, credentials: { accessKeyId: accessKeyId!, secretAccessKey: secretAccessKey!, ...(process.env.AWS_SESSION_TOKEN ? { sessionToken: process.env.AWS_SESSION_TOKEN } : {}) } })
      const cfg = await client.send(new DescribeConfigurationSetCommand({ ConfigurationSetName: configSet }))
      result.sesConfigSetOk = !!cfg
    } catch {
      result.sesConfigSetOk = false
    }
  }

  return NextResponse.json(result)
}

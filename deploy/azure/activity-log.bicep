// The subscription's Activity Log, exported to Trustline's Log Analytics
// workspace (security review 43, S3): on its own Azure keeps it 90 days,
// and it is the only record of who started a redaction job, under which
// identity. A module of main.bicep, deployed at subscription scope; the
// table (AzureActivity) is kept redactionEvidenceDays there.
//
// Untested against a live subscription and not compiled here.
targetScope = 'subscription'

@description('The diagnostic setting\'s name, one per installation in the subscription.')
param settingName string

@description('The Log Analytics workspace that receives it.')
param workspaceId string

resource activityLog 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: settingName
  properties: {
    workspaceId: workspaceId
    logs: [
      // Every create, update and delete: container groups, role assignments, diagnostic settings.
      { category: 'Administrative', enabled: true }
      { category: 'Security', enabled: true }
      { category: 'Policy', enabled: true }
      // The alerts on the redaction identity and key, once the tenant has them (README).
      { category: 'Alert', enabled: true }
    ]
  }
}

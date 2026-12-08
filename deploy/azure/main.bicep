// Trustline on Azure: one company, one installation (deploy/azure/README.md).
//
//   - App Service (Linux containers), one plan: the web app (public, HTTPS
//     only) and the API (reachable from the web app's subnet only; exactly
//     one instance, since the email, deadline, digest, audit-chain and export
//     workers run inside it and its rate limits are in memory). PDFs are
//     printed by a sidecar container of the API that is given no secret.
//   - Azure Database for PostgreSQL Flexible Server 16, private access only,
//     reachable on 5432 from the API's and the jobs' subnets alone (NSG).
//   - Two Key Vaults, created first by bootstrap.sh:
//       app vault   the API's secrets; the API's identity may read each of
//                   them, one by one, and nothing else;
//       admin vault the owner's database URL and the administrator's
//                   password; read only by deployers and the jobs' identity.
//   - Three identities (security review 34, H1): web (pulls its image, no
//     vault), api (pulls its images, reads its own secrets), jobs (pulls the
//     API image, reads the admin vault and the two role URLs).
//   - Azure Container Registry; Azure Files share for the API's exports;
//     Log Analytics: 90 days interactive, 365 in total.
//   - The evidence of who ran a redaction (security review 43, S3): the
//     subscription's Activity Log (activity-log.bicep) and both vaults'
//     AuditEvent logs go to Log Analytics too, kept redactionEvidenceDays.
//
// Untested against a live subscription and not compiled here: validate with
//   az bicep build -f main.bicep
//   az deployment group what-if -g <rg> -f main.bicep -p main.bicepparam

@description('Short name used in every resource name, lowercase letters and digits, 3-10 characters.')
@minLength(3)
@maxLength(10)
param prefix string = 'trustline'

@description('Makes the global names unique (registry, storage, database, apps): 3-8 lowercase letters or digits, e.g. your company short name.')
@minLength(3)
@maxLength(8)
param nameSuffix string

@description('The app vault (the API\'s secrets), created by bootstrap.sh in this resource group.')
param vaultName string

@description('The admin vault (owner URL, administrator password), created by bootstrap.sh in this resource group.')
param adminVaultName string

param location string = resourceGroup().location

@description('App Service plan SKU. P0v3 (1 vCPU, 4 GB) is enough for under 100 staff; P1v3 (2 vCPU, 8 GB) for headroom.')
param appServiceSku string = 'P0v3'

@description('PostgreSQL compute. Burstable B2s (2 vCores, 4 GB) for under 100 staff.')
param postgresSku string = 'Standard_B2s'
param postgresTier string = 'Burstable'
param postgresStorageGb int = 64

@description('Days of point-in-time backups kept by Azure (7-35).')
@minValue(7)
@maxValue(35)
param postgresBackupDays int = 35

@description('Copy the automated backups to the paired region.')
param postgresGeoRedundantBackup bool = true

@description('Owner (administrator) login of the database: runs migrations only.')
param postgresAdminLogin string = 'trustline'

@description('The administrator password: read from the admin vault by the deployment (main.bicepparam), never typed in.')
@secure()
param postgresAdminPassword string

@description('Image tag of trustline-api, trustline-pdf and trustline-web in the registry.')
param imageTag string

@description('The address users open, e.g. trustline.example.com (custom domain added after DNS is set; see README).')
param publicHostName string

@description('Number of proxies in front of the web app that write X-Forwarded-For. App Service: 2 (its front end for the web app, then for the API); verify with the README check.')
param trustProxyHops int = 2

@description('SMTP host of the mail service. Empty: emails stay in the outbox.')
param smtpHost string = ''
param smtpPort int = 587
param smtpUser string = ''
param mailFromAddress string = ''
param mailFromName string = 'Trustline'

@description('Days logs stay immediately searchable (interactive), and in total (PCI DSS 10.5.1: 90 and 365).')
param logInteractiveDays int = 90
param logTotalDays int = 365

@description('Days the Activity Log and the vaults\' AuditEvent logs are kept in Log Analytics (security review 43, S3): who started a redaction job, and who read the redaction key. Set it to at least as long as the company keeps its purge records (card-data-purge.md, step 9). 2555 is seven years; Log Analytics keeps 4383 at most.')
@minValue(365)
@maxValue(4383)
param redactionEvidenceDays int = 2555

@description('Export the subscription\'s Activity Log to the workspace (a subscription-level diagnostic setting: whoever deploys needs Monitoring Contributor, or Owner, on the subscription). False only where the subscription already exports it for at least redactionEvidenceDays.')
param exportActivityLog bool = true

@description('Redaction keys retired, each with its cut-off: <key id>@<moment>, comma-separated (README, the redaction register\'s key). Public, not a secret.')
param auditRedactionRetiredKeyIds string = ''

var names = {
  vnet: '${prefix}-vnet'
  logs: '${prefix}-logs'
  registry: '${prefix}acr${nameSuffix}'
  storage: take('${prefix}st${nameSuffix}', 24)
  postgres: '${prefix}-pg-${nameSuffix}'
  plan: '${prefix}-plan'
  api: '${prefix}-api-${nameSuffix}'
  web: '${prefix}-web-${nameSuffix}'
}

var subnets = {
  web: '10.20.1.0/24'
  postgres: '10.20.2.0/24'
  jobs: '10.20.3.0/24'
  api: '10.20.4.0/24'
}

// ---- Logs --------------------------------------------------------------------

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: names.logs
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: logInteractiveDays
  }
}

// The tables the apps and the database write to: searchable for
// logInteractiveDays, kept (archived) to logTotalDays.
var logTables = [
  'AppServiceConsoleLogs'
  'AppServiceHTTPLogs'
  'AppServicePlatformLogs'
  'AppServiceAuditLogs'
  'AzureDiagnostics'
]
resource logRetention 'Microsoft.OperationalInsights/workspaces/tables@2022-10-01' = [
  for table in logTables: {
    parent: logs
    name: table
    properties: {
      retentionInDays: logInteractiveDays
      totalRetentionInDays: logTotalDays
    }
  }
]

// Who started a redaction job, and who read the redaction key (security
// review 43, S3): the Activity Log on its own keeps 90 days. Both are
// searchable for logInteractiveDays and kept redactionEvidenceDays, as long
// as the purge records they stand behind. One table at a time: the
// workspace takes one change of its tables at once.
var evidenceTables = [
  'AzureActivity'
  'AZKVAuditLogs'
]
@batchSize(1)
resource evidenceRetention 'Microsoft.OperationalInsights/workspaces/tables@2022-10-01' = [
  for table in evidenceTables: {
    parent: logs
    name: table
    properties: {
      retentionInDays: logInteractiveDays
      totalRetentionInDays: redactionEvidenceDays
    }
    dependsOn: [logRetention]
  }
]

// The subscription's Activity Log: every container group created (a
// redaction job, under whose sign-in, with which identity) and every role
// assignment. A setting of the subscription, so a module of its own.
module activityLog 'activity-log.bicep' = if (exportActivityLog) {
  name: '${prefix}-activity-log'
  scope: subscription()
  params: {
    settingName: '${prefix}-activity-log-${nameSuffix}'
    workspaceId: logs.id
  }
}

// ---- Identities: one per role, each with only what it needs ------------------

resource webIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: '${prefix}-web-id'
  location: location
}
resource apiIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: '${prefix}-api-id'
  location: location
}
resource jobIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: '${prefix}-job-id'
  location: location
}
// The redaction job's own identity (security review 41, M1): the owner's URL
// and the redaction register's private key, nothing else. Never the
// checkpoints' key: one identity with both could rewrite the trail and
// re-sign it.
resource redactIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: '${prefix}-redact-id'
  location: location
}

// ---- Network -------------------------------------------------------------------

// The database accepts 5432 from the API's and the jobs' subnets, and
// nothing from anywhere else in the network (the web app's subnet included).
resource pgNsg 'Microsoft.Network/networkSecurityGroups@2024-05-01' = {
  name: '${prefix}-pg-nsg'
  location: location
  properties: {
    securityRules: [
      {
        name: 'postgres-from-api'
        properties: {
          priority: 100
          direction: 'Inbound'
          access: 'Allow'
          protocol: 'Tcp'
          sourceAddressPrefix: subnets.api
          sourcePortRange: '*'
          destinationAddressPrefix: subnets.postgres
          destinationPortRange: '5432'
        }
      }
      {
        name: 'postgres-from-jobs'
        properties: {
          priority: 110
          direction: 'Inbound'
          access: 'Allow'
          protocol: 'Tcp'
          sourceAddressPrefix: subnets.jobs
          sourcePortRange: '*'
          destinationAddressPrefix: subnets.postgres
          destinationPortRange: '5432'
        }
      }
      {
        name: 'deny-other-vnet'
        properties: {
          priority: 4000
          direction: 'Inbound'
          access: 'Deny'
          protocol: '*'
          sourceAddressPrefix: 'VirtualNetwork'
          sourcePortRange: '*'
          destinationAddressPrefix: '*'
          destinationPortRange: '*'
        }
      }
    ]
  }
}

resource vnet 'Microsoft.Network/virtualNetworks@2024-05-01' = {
  name: names.vnet
  location: location
  properties: {
    addressSpace: { addressPrefixes: ['10.20.0.0/16'] }
    subnets: [
      {
        // The web app's outbound; the API accepts connections from here only.
        name: 'web'
        properties: {
          addressPrefix: subnets.web
          delegations: [{ name: 'web', properties: { serviceName: 'Microsoft.Web/serverFarms' } }]
          serviceEndpoints: [{ service: 'Microsoft.Web' }]
        }
      }
      {
        // The API's outbound: the database, the exports share, Key Vault.
        name: 'api'
        properties: {
          addressPrefix: subnets.api
          delegations: [{ name: 'web', properties: { serviceName: 'Microsoft.Web/serverFarms' } }]
          serviceEndpoints: [{ service: 'Microsoft.Storage' }]
        }
      }
      {
        name: 'postgres'
        properties: {
          addressPrefix: subnets.postgres
          delegations: [{ name: 'pg', properties: { serviceName: 'Microsoft.DBforPostgreSQL/flexibleServers' } }]
          networkSecurityGroup: { id: pgNsg.id }
        }
      }
      {
        // One-off jobs (migrations, admin tasks) as Azure Container Instances.
        name: 'jobs'
        properties: {
          addressPrefix: subnets.jobs
          delegations: [{ name: 'aci', properties: { serviceName: 'Microsoft.ContainerInstance/containerGroups' } }]
        }
      }
    ]
  }
}

// ---- Database ------------------------------------------------------------------

resource pgDns 'Microsoft.Network/privateDnsZones@2024-06-01' = {
  name: '${names.postgres}.private.postgres.database.azure.com'
  location: 'global'
}

resource pgDnsLink 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2024-06-01' = {
  parent: pgDns
  name: 'vnet'
  location: 'global'
  properties: {
    virtualNetwork: { id: vnet.id }
    registrationEnabled: false
  }
}

resource postgres 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' = {
  name: names.postgres
  location: location
  sku: { name: postgresSku, tier: postgresTier }
  properties: {
    version: '16'
    administratorLogin: postgresAdminLogin
    administratorLoginPassword: postgresAdminPassword
    authConfig: { activeDirectoryAuth: 'Disabled', passwordAuth: 'Enabled' }
    storage: { storageSizeGB: postgresStorageGb, autoGrow: 'Enabled' }
    backup: {
      backupRetentionDays: postgresBackupDays
      geoRedundantBackup: postgresGeoRedundantBackup ? 'Enabled' : 'Disabled'
    }
    network: {
      delegatedSubnetResourceId: '${vnet.id}/subnets/postgres'
      privateDnsZoneArmResourceId: pgDns.id
      publicNetworkAccess: 'Disabled'
    }
    highAvailability: { mode: 'Disabled' }
  }
  dependsOn: [pgDnsLink]
}

resource database 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2024-08-01' = {
  parent: postgres
  name: 'trustline'
  properties: { charset: 'UTF8', collation: 'en_US.utf8' }
}

// Server parameters, one at a time (Azure applies them in order): TLS 1.2+
// for every connection; every connection logged; pgaudit loaded, so that
// the owner's statements are audited (run-job.sh db-audit sets it for the
// owner role, security review 34, M5). shared_preload_libraries needs a
// restart of the server, which Azure does when it changes.
var pgParameters = [
  { name: 'require_secure_transport', value: 'on' }
  { name: 'ssl_min_protocol_version', value: 'TLSv1.2' }
  { name: 'log_connections', value: 'on' }
  { name: 'log_disconnections', value: 'on' }
  { name: 'azure.extensions', value: 'PGAUDIT' }
  { name: 'shared_preload_libraries', value: 'pgaudit' }
  { name: 'pgaudit.log', value: 'none' }
]
@batchSize(1)
resource pgConfig 'Microsoft.DBforPostgreSQL/flexibleServers/configurations@2024-08-01' = [
  for p in pgParameters: {
    parent: postgres
    name: p.name
    properties: { value: p.value, source: 'user-override' }
  }
]

resource pgDiagnostics 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  scope: postgres
  name: 'logs'
  properties: {
    workspaceId: logs.id
    logs: [{ categoryGroup: 'allLogs', enabled: true }]
  }
}

// ---- Registry, vaults, storage -------------------------------------------------

resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: names.registry
  location: location
  sku: { name: 'Basic' }
  properties: { adminUserEnabled: false }
}

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: vaultName
}

resource adminVault 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: adminVaultName
}

// Every read of a secret, by whom (security review 43, S3): the redaction
// key and the owner's URL above all. Into their own table (AZKVAuditLogs),
// which is kept redactionEvidenceDays; AzureDiagnostics keeps logTotalDays.
var vaultAudit = {
  workspaceId: logs.id
  logAnalyticsDestinationType: 'Dedicated'
  logs: [{ category: 'AuditEvent', enabled: true }]
}
resource vaultLogs 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  scope: vault
  name: 'audit'
  properties: vaultAudit
  dependsOn: [evidenceRetention]
}
resource adminVaultLogs 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  scope: adminVault
  name: 'audit'
  properties: vaultAudit
  dependsOn: [evidenceRetention]
}

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: names.storage
  location: location
  sku: { name: 'Standard_ZRS' }
  kind: 'StorageV2'
  properties: {
    minimumTlsVersion: 'TLS1_2'
    allowBlobPublicAccess: false
    allowSharedKeyAccess: true // Azure Files mounts on App Service still need the key.
    supportsHttpsTrafficOnly: true
    networkAcls: {
      defaultAction: 'Deny'
      virtualNetworkRules: [{ id: '${vnet.id}/subnets/api', action: 'Allow' }]
    }
  }
}

resource exportsShare 'Microsoft.Storage/storageAccounts/fileServices/shares@2023-05-01' = {
  name: '${storage.name}/default/exports'
  properties: { shareQuota: 100 }
}

// Evidence attachments (docs/specs/attachments.md): a private container,
// written by the API's identity (no key), each new file scanned by Defender
// for Storage, whose verdict the API reads before serving it.
resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    // A removed attachment is gone after this, not kept in versions.
    deleteRetentionPolicy: { enabled: true, days: 7 }
    isVersioningEnabled: false
  }
}
resource attachmentsContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: 'attachments'
  properties: { publicAccess: 'None' }
}
resource attachmentsWrite 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: attachmentsContainer
  name: guid(attachmentsContainer.id, apiIdentity.id, 'ba92f5b4-2d11-453d-a403-e96b0029c9fe')
  properties: {
    // Storage Blob Data Contributor: read, write, delete blobs and their tags.
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'ba92f5b4-2d11-453d-a403-e96b0029c9fe')
    principalId: apiIdentity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}
resource malwareScanning 'Microsoft.Security/defenderForStorageSettings@2022-12-01-preview' = {
  scope: storage
  name: 'current'
  properties: {
    isEnabled: true
    malwareScanning: { onUpload: { isEnabled: true, capGBPerMonth: 100 } }
    sensitiveDataDiscovery: { isEnabled: false }
    overrideSubscriptionLevelSettings: true
  }
}

// The share's key goes into the app vault, not into the site's
// configuration (security review 34, L6); the mount reads it from there.
resource storageKeySecret 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: vault
  name: 'storage-account-key'
  properties: { value: storage.listKeys().keys[0].value }
}

// ---- Who may read what -----------------------------------------------------------

var roles = {
  keyVaultSecretsUser: '4633458b-17de-408a-b874-0445c86b69e6'
  acrPull: '7f951dff-4ed6-4f2c-87bd-4c4ff5c1c1cc'
}

// Every identity pulls from the registry; nothing else is given to the web app.
// The loop and the names use what is known before the deployment starts
// (the identities' ids); the principal ids, known only once the identities
// exist, are read inside (Bicep BCP178/BCP120). The names are as before.
var pullerIds = [webIdentity.id, apiIdentity.id, jobIdentity.id, redactIdentity.id]
resource registryPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for (pullerId, i) in pullerIds: {
    scope: registry
    name: guid(registry.id, pullerId, roles.acrPull)
    properties: {
      roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.acrPull)
      principalId: [webIdentity.properties.principalId, apiIdentity.properties.principalId, jobIdentity.properties.principalId, redactIdentity.properties.principalId][i]
      principalType: 'ServicePrincipal'
    }
  }
]

// The API reads its own secrets, each by name; never the admin vault.
var apiSecrets = [
  'database-url-app'
  'database-url-platform'
  'audit-signing-key'
  'audit-redaction-public-key'
  'export-signing-key'
  'export-storage-key'
  'signing-pin-pepper'
  'two-factor-key'
  'email-link-secret'
  'smtp-password'
  'storage-account-key'
]
resource apiSecretRefs 'Microsoft.KeyVault/vaults/secrets@2023-07-01' existing = [
  for name in apiSecrets: {
    parent: vault
    name: name
  }
]
resource apiSecretRead 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for (name, i) in apiSecrets: {
    scope: apiSecretRefs[i]
    name: guid(vault.id, name, apiIdentity.id, roles.keyVaultSecretsUser)
    properties: {
      roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultSecretsUser)
      principalId: apiIdentity.properties.principalId
      principalType: 'ServicePrincipal'
    }
    dependsOn: [storageKeySecret]
  }
]

// The jobs read the admin vault, and the two role URLs (migrations set those
// roles' passwords).
resource jobAdminRead 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: adminVault
  name: guid(adminVault.id, jobIdentity.id, roles.keyVaultSecretsUser)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultSecretsUser)
    principalId: jobIdentity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}
var jobAppSecrets = ['database-url-app', 'database-url-platform']
resource jobSecretRefs 'Microsoft.KeyVault/vaults/secrets@2023-07-01' existing = [
  for name in jobAppSecrets: {
    parent: vault
    name: name
  }
]
resource jobSecretRead 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for (name, i) in jobAppSecrets: {
    scope: jobSecretRefs[i]
    name: guid(vault.id, name, jobIdentity.id, roles.keyVaultSecretsUser)
    properties: {
      roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultSecretsUser)
      principalId: jobIdentity.properties.principalId
      principalType: 'ServicePrincipal'
    }
  }
]

// The redaction job reads the owner's URL and the redaction key, each by
// name, and nothing else (security review 41, M1).
resource ownerUrlRef 'Microsoft.KeyVault/vaults/secrets@2023-07-01' existing = {
  parent: adminVault
  name: 'database-url-owner'
}
resource redactOwnerRead 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: ownerUrlRef
  name: guid(adminVault.id, 'database-url-owner', redactIdentity.id, roles.keyVaultSecretsUser)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultSecretsUser)
    principalId: redactIdentity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}
resource redactionKeyRef 'Microsoft.KeyVault/vaults/secrets@2023-07-01' existing = {
  parent: vault
  name: 'audit-redaction-key'
}
resource redactKeyRead 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: redactionKeyRef
  name: guid(vault.id, 'audit-redaction-key', redactIdentity.id, roles.keyVaultSecretsUser)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultSecretsUser)
    principalId: redactIdentity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

// ---- Apps ------------------------------------------------------------------------

resource plan 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: names.plan
  location: location
  kind: 'linux'
  sku: { name: appServiceSku }
  properties: { reserved: true }
}

// A Key Vault reference for an app setting.
func secret(vaultName string, name string) string => '@Microsoft.KeyVault(VaultName=${vaultName};SecretName=${name})'

var hardenedSite = {
  httpsOnly: true
  clientAffinityEnabled: false
  vnetRouteAllEnabled: true
}

var hardenedConfig = {
  alwaysOn: true
  numberOfWorkers: 1
  healthCheckPath: '/api/v1/health'
  minTlsVersion: '1.2'
  scmMinTlsVersion: '1.2'
  ftpsState: 'Disabled'
  http20Enabled: true
  scmIpSecurityRestrictionsDefaultAction: 'Deny'
  scmIpSecurityRestrictionsUseMain: false
}

resource api 'Microsoft.Web/sites@2024-04-01' = {
  name: names.api
  location: location
  kind: 'app,linux,container'
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${apiIdentity.id}': {} } }
  properties: union(hardenedSite, {
    serverFarmId: plan.id
    keyVaultReferenceIdentity: apiIdentity.id
    virtualNetworkSubnetId: '${vnet.id}/subnets/api'
    siteConfig: union(hardenedConfig, {
      // Containers defined below (main + PDF sidecar).
      linuxFxVersion: 'sitecontainers'
      // Only the web app (from its subnet) may connect.
      ipSecurityRestrictionsDefaultAction: 'Deny'
      ipSecurityRestrictions: [
        { name: 'web-app', priority: 100, action: 'Allow', vnetSubnetResourceId: '${vnet.id}/subnets/web' }
      ]
      azureStorageAccounts: {
        exports: {
          type: 'AzureFiles'
          accountName: storage.name
          shareName: 'exports'
          mountPath: '/var/lib/trustline/exports'
          // Read from the vault (security review 34, L6). Verify on the
          // first deployment that the mount resolves it; see README.
          accessKey: secret(vault.name, 'storage-account-key')
        }
      }
      appSettings: [
        { name: 'WEBSITES_ENABLE_APP_SERVICE_STORAGE', value: 'false' }
        { name: 'NODE_ENV', value: 'production' }
        { name: 'API_HOST', value: '0.0.0.0' }
        { name: 'API_PORT', value: '3001' }
        { name: 'TRUST_PROXY_HOPS', value: string(trustProxyHops) }
        { name: 'WEB_BASE_URL', value: 'https://${publicHostName}' }
        { name: 'APP_DATABASE_URL', value: secret(vault.name, 'database-url-app') }
        { name: 'PLATFORM_DATABASE_URL', value: secret(vault.name, 'database-url-platform') }
        { name: 'AUDIT_SIGNING_KEY', value: secret(vault.name, 'audit-signing-key') }
        // Checks redaction rows only; the private key is the redaction job's.
        { name: 'AUDIT_REDACTION_PUBLIC_KEYS', value: secret(vault.name, 'audit-redaction-public-key') }
        // A retired key's cut-off (security review 43, S4). Without one, the API does not start.
        { name: 'AUDIT_REDACTION_RETIRED_KEY_IDS', value: auditRedactionRetiredKeyIds }
        { name: 'EXPORT_SIGNING_KEY', value: secret(vault.name, 'export-signing-key') }
        { name: 'EXPORT_STORAGE_KEY', value: secret(vault.name, 'export-storage-key') }
        { name: 'EXPORT_STORAGE_DIR', value: '/var/lib/trustline/exports' }
        { name: 'SIGNING_PIN_PEPPER', value: secret(vault.name, 'signing-pin-pepper') }
        { name: 'TWO_FACTOR_KEY', value: secret(vault.name, 'two-factor-key') }
        { name: 'EMAIL_LINK_SECRET', value: secret(vault.name, 'email-link-secret') }
        { name: 'SMTP_HOST', value: smtpHost }
        { name: 'SMTP_PORT', value: string(smtpPort) }
        { name: 'SMTP_TLS', value: 'starttls' }
        { name: 'SMTP_USER', value: smtpUser }
        { name: 'SMTP_PASSWORD', value: secret(vault.name, 'smtp-password') }
        { name: 'MAIL_FROM_ADDRESS', value: mailFromAddress }
        { name: 'MAIL_FROM_NAME', value: mailFromName }
        { name: 'AI_PROVIDERS', value: 'fake' }
        // Evidence attachments: Azure Blob through the API's identity, scanned.
        { name: 'ATTACHMENT_STORE', value: 'azure-blob' }
        { name: 'ATTACHMENT_BLOB_ACCOUNT_URL', value: storage.properties.primaryEndpoints.blob }
        { name: 'ATTACHMENT_BLOB_CONTAINER', value: 'attachments' }
        { name: 'ATTACHMENT_BLOB_CLIENT_ID', value: apiIdentity.properties.clientId }
        { name: 'ATTACHMENT_SCAN', value: 'required' }
        // The PDF sidecar, on this site's own loopback.
        { name: 'PDF_RENDERER_URL', value: 'http://127.0.0.1:3002' }
        { name: 'PDF_RENDER_PORT', value: '3002' }
      ]
    })
  })
  dependsOn: [apiSecretRead, registryPull, exportsShare, attachmentsWrite]
}

// The API's containers (App Service sidecars): the API, and the PDF
// renderer (security review 34, M4), which is given no app setting, so no
// secret. It shares the site's network namespace (sidecars cannot be cut off
// from it), listens on 127.0.0.1:3002 only, and Chromium itself is started
// with every network path closed (renderer.ts).
// `inheritAppSettingsAndConnectionStrings` exists from API version
// 2024-11-01; an older version does not know it, and the renderer would be
// given every app setting, secrets included (security review 34, M4).
resource apiMain 'Microsoft.Web/sites/sitecontainers@2024-11-01' = {
  parent: api
  name: 'api'
  properties: {
    image: '${registry.properties.loginServer}/trustline-api:${imageTag}'
    isMain: true
    targetPort: '3001'
    authType: 'UserAssigned'
    userManagedIdentityClientId: apiIdentity.properties.clientId
    // Every app setting, the secrets' Key Vault references included.
    inheritAppSettingsAndConnectionStrings: true
  }
}

resource apiPdf 'Microsoft.Web/sites/sitecontainers@2024-11-01' = {
  parent: api
  name: 'pdf'
  properties: {
    image: '${registry.properties.loginServer}/trustline-pdf:${imageTag}'
    isMain: false
    authType: 'UserAssigned'
    userManagedIdentityClientId: apiIdentity.properties.clientId
    inheritAppSettingsAndConnectionStrings: false
    // Only this, from the app setting of the same name (a value here names
    // an app setting): listen on 127.0.0.1:3002 instead of a socket.
    environmentVariables: [
      { name: 'PDF_RENDER_PORT', value: 'PDF_RENDER_PORT' }
    ]
  }
}

resource web 'Microsoft.Web/sites@2024-04-01' = {
  name: names.web
  location: location
  kind: 'app,linux,container'
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${webIdentity.id}': {} } }
  properties: union(hardenedSite, {
    serverFarmId: plan.id
    virtualNetworkSubnetId: '${vnet.id}/subnets/web'
    siteConfig: union(hardenedConfig, {
      // Built with --build-arg API_URL=https://<api>.azurewebsites.net (README).
      linuxFxVersion: 'DOCKER|${registry.properties.loginServer}/trustline-web:${imageTag}'
      acrUseManagedIdentityCreds: true
      acrUserManagedIdentityID: webIdentity.properties.clientId
      appSettings: [
        { name: 'WEBSITES_PORT', value: '3000' }
        { name: 'WEBSITES_ENABLE_APP_SERVICE_STORAGE', value: 'false' }
      ]
    })
  })
  dependsOn: [registryPull]
}

// No basic (user name and password) publishing to either app (security
// review 34, L6): deployments use Entra ID.
resource apiScmBasic 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2023-12-01' = {
  parent: api
  name: 'scm'
  properties: { allow: false }
}
resource apiFtpBasic 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2023-12-01' = {
  parent: api
  name: 'ftp'
  properties: { allow: false }
}
resource webScmBasic 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2023-12-01' = {
  parent: web
  name: 'scm'
  properties: { allow: false }
}
resource webFtpBasic 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2023-12-01' = {
  parent: web
  name: 'ftp'
  properties: { allow: false }
}

var appLogs = [
  { category: 'AppServiceConsoleLogs', enabled: true }
  { category: 'AppServiceHTTPLogs', enabled: true }
  { category: 'AppServicePlatformLogs', enabled: true }
  { category: 'AppServiceAuditLogs', enabled: true }
]

resource apiLogs 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  scope: api
  name: 'logs'
  properties: { workspaceId: logs.id, logs: appLogs }
}

resource webLogs 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  scope: web
  name: 'logs'
  properties: { workspaceId: logs.id, logs: appLogs }
}

output registryLoginServer string = registry.properties.loginServer
output postgresHost string = '${names.postgres}.postgres.database.azure.com'
output apiHostName string = api.properties.defaultHostName
output webHostName string = web.properties.defaultHostName
output jobsSubnetId string = '${vnet.id}/subnets/jobs'
output jobIdentityId string = jobIdentity.id
output redactIdentityId string = redactIdentity.id

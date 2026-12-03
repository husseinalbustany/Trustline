// Trustline on Azure: one company, one installation (deploy/azure/README.md).
//
//   - App Service (Linux containers), one plan: the web app (public, HTTPS
//     only) and the API (reachable from the web app's VNet subnet only;
//     exactly one instance, since the email, deadline, digest, audit-chain and
//     export workers run inside it and its rate limits are in memory).
//   - Azure Database for PostgreSQL Flexible Server 16, private access only.
//   - Key Vault (RBAC, created first by bootstrap.sh) for every secret; the
//     apps read them as Key Vault references through a user-assigned
//     identity. The only secret parameter is the database administrator's
//     password, passed from the vault at deployment (README).
//   - Azure Container Registry for the two images; pulled by the same identity.
//   - Azure Files share for the API's export archives.
//   - Log Analytics for the apps' and the database's logs.
//
// Untested against a live subscription: validate with
//   az deployment group what-if -g <rg> -f main.bicep -p main.bicepparam

@description('Short name used in every resource name, lowercase letters and digits, 3-10 characters.')
@minLength(3)
@maxLength(10)
param prefix string = 'trustline'

@description('Makes the global names unique (registry, storage, database, apps): 3-8 lowercase letters or digits, e.g. your company short name.')
@minLength(3)
@maxLength(8)
param nameSuffix string

@description('The Key Vault holding the secrets, created beforehand by deploy/azure/bootstrap.sh in this resource group.')
param vaultName string

param location string = resourceGroup().location

@description('App Service plan SKU. P0v3 (1 vCPU, 4 GB) is enough for under 100 staff; P1v3 (2 vCPU, 8 GB) for headroom. Basic (B2) works but has no deployment slots and fewer outbound IPs.')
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

@description('The administrator password: pass it from the vault (README), never type it into a parameters file.')
@secure()
param postgresAdminPassword string

@description('Image tag of trustline-api and trustline-web in the registry.')
param imageTag string

@description('The address users open, e.g. trustline.example.com (custom domain added after DNS is set; see README).')
param publicHostName string

@description('Number of proxies in front of the web app that write X-Forwarded-For. App Service: 2 (its front end for the web app, then for the API); verify with the README check.')
param trustProxyHops int = 2

@description('SMTP host of the mail service (Microsoft 365, Azure Communication Services Email, or another). Empty: emails stay in the outbox.')
param smtpHost string = ''
param smtpPort int = 587
param smtpUser string = ''
param mailFromAddress string = ''
param mailFromName string = 'Trustline'

var names = {
  identity: '${prefix}-id'
  vnet: '${prefix}-vnet'
  logs: '${prefix}-logs'
  registry: '${prefix}acr${nameSuffix}'
  storage: take('${prefix}st${nameSuffix}', 24)
  postgres: '${prefix}-pg-${nameSuffix}'
  plan: '${prefix}-plan'
  api: '${prefix}-api-${nameSuffix}'
  web: '${prefix}-web-${nameSuffix}'
}

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: names.logs
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 90
  }
}

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: names.identity
  location: location
}

resource vnet 'Microsoft.Network/virtualNetworks@2024-05-01' = {
  name: names.vnet
  location: location
  properties: {
    addressSpace: { addressPrefixes: ['10.20.0.0/16'] }
    subnets: [
      {
        // Outbound of both apps; the API accepts connections from here only.
        name: 'apps'
        properties: {
          addressPrefix: '10.20.1.0/24'
          delegations: [{ name: 'web', properties: { serviceName: 'Microsoft.Web/serverFarms' } }]
          serviceEndpoints: [{ service: 'Microsoft.Web' }, { service: 'Microsoft.Storage' }]
        }
      }
      {
        name: 'postgres'
        properties: {
          addressPrefix: '10.20.2.0/24'
          delegations: [{ name: 'pg', properties: { serviceName: 'Microsoft.DBforPostgreSQL/flexibleServers' } }]
        }
      }
      {
        // One-off jobs (migrations, admin tasks) as Azure Container Instances.
        name: 'jobs'
        properties: {
          addressPrefix: '10.20.3.0/24'
          delegations: [{ name: 'aci', properties: { serviceName: 'Microsoft.ContainerInstance/containerGroups' } }]
        }
      }
    ]
  }
}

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

// TLS 1.2+ only, and every connection encrypted (on by default; kept so).
resource pgTls 'Microsoft.DBforPostgreSQL/flexibleServers/configurations@2024-08-01' = {
  parent: postgres
  name: 'require_secure_transport'
  properties: { value: 'on', source: 'user-override' }
}

resource pgTlsVersion 'Microsoft.DBforPostgreSQL/flexibleServers/configurations@2024-08-01' = {
  parent: postgres
  name: 'ssl_min_protocol_version'
  properties: { value: 'TLSv1.2', source: 'user-override' }
  dependsOn: [pgTls]
}

resource pgDiagnostics 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  scope: postgres
  name: 'logs'
  properties: {
    workspaceId: logs.id
    logs: [{ categoryGroup: 'allLogs', enabled: true }]
  }
}

resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: names.registry
  location: location
  sku: { name: 'Basic' }
  properties: { adminUserEnabled: false }
}

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: vaultName
}

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: names.storage
  location: location
  sku: { name: 'Standard_ZRS' }
  kind: 'StorageV2'
  properties: {
    minimumTlsVersion: 'TLS1_2'
    allowBlobPublicAccess: false
    supportsHttpsTrafficOnly: true
    networkAcls: {
      defaultAction: 'Deny'
      virtualNetworkRules: [{ id: '${vnet.id}/subnets/apps', action: 'Allow' }]
    }
  }
}

resource exportsShare 'Microsoft.Storage/storageAccounts/fileServices/shares@2023-05-01' = {
  name: '${storage.name}/default/exports'
  properties: { shareQuota: 100 }
}

// The apps' identity may read secrets and pull images; nothing else.
var roles = {
  keyVaultSecretsUser: '4633458b-17de-408a-b874-0445c86b69e6'
  acrPull: '7f951dff-4ed6-4f2c-87bd-4c4ff5c1c1cc'
}

resource vaultRead 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vault
  name: guid(vault.id, identity.id, roles.keyVaultSecretsUser)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultSecretsUser)
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource registryPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: registry
  name: guid(registry.id, identity.id, roles.acrPull)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.acrPull)
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource plan 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: names.plan
  location: location
  kind: 'linux'
  sku: { name: appServiceSku }
  properties: { reserved: true }
}

// A Key Vault reference for an app setting.
func secret(vaultName string, name string) string => '@Microsoft.KeyVault(VaultName=${vaultName};SecretName=${name})'

var pgHost = '${names.postgres}.postgres.database.azure.com'

var commonSite = {
  httpsOnly: true
  keyVaultReferenceIdentity: identity.id
  virtualNetworkSubnetId: '${vnet.id}/subnets/apps'
  vnetRouteAllEnabled: true
  clientAffinityEnabled: false
}

resource api 'Microsoft.Web/sites@2024-04-01' = {
  name: names.api
  location: location
  kind: 'app,linux,container'
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${identity.id}': {} } }
  properties: union(commonSite, {
    serverFarmId: plan.id
    siteConfig: {
      linuxFxVersion: 'DOCKER|${registry.properties.loginServer}/trustline-api:${imageTag}'
      acrUseManagedIdentityCreds: true
      acrUserManagedIdentityID: identity.properties.clientId
      alwaysOn: true
      numberOfWorkers: 1
      healthCheckPath: '/api/v1/health'
      minTlsVersion: '1.2'
      ftpsState: 'Disabled'
      http20Enabled: true
      // Only the web app (through the apps subnet) may connect.
      ipSecurityRestrictionsDefaultAction: 'Deny'
      ipSecurityRestrictions: [
        { name: 'web-app', priority: 100, action: 'Allow', vnetSubnetResourceId: '${vnet.id}/subnets/apps' }
      ]
      scmIpSecurityRestrictionsDefaultAction: 'Deny'
      scmIpSecurityRestrictionsUseMain: false
      azureStorageAccounts: {
        exports: {
          type: 'AzureFiles'
          accountName: storage.name
          shareName: 'exports'
          mountPath: '/var/lib/trustline/exports'
          accessKey: storage.listKeys().keys[0].value
        }
      }
      appSettings: [
        { name: 'WEBSITES_PORT', value: '3001' }
        { name: 'WEBSITES_ENABLE_APP_SERVICE_STORAGE', value: 'false' }
        { name: 'NODE_ENV', value: 'production' }
        { name: 'API_HOST', value: '0.0.0.0' }
        { name: 'API_PORT', value: '3001' }
        { name: 'TRUST_PROXY_HOPS', value: string(trustProxyHops) }
        { name: 'WEB_BASE_URL', value: 'https://${publicHostName}' }
        { name: 'APP_DATABASE_URL', value: secret(vault.name, 'database-url-app') }
        { name: 'PLATFORM_DATABASE_URL', value: secret(vault.name, 'database-url-platform') }
        { name: 'AUDIT_SIGNING_KEY', value: secret(vault.name, 'audit-signing-key') }
        { name: 'EXPORT_SIGNING_KEY', value: secret(vault.name, 'export-signing-key') }
        { name: 'EXPORT_STORAGE_KEY', value: secret(vault.name, 'export-storage-key') }
        { name: 'EXPORT_STORAGE_DIR', value: '/var/lib/trustline/exports' }
        { name: 'SIGNING_PIN_PEPPER', value: secret(vault.name, 'signing-pin-pepper') }
        { name: 'EMAIL_LINK_SECRET', value: secret(vault.name, 'email-link-secret') }
        { name: 'SMTP_HOST', value: smtpHost }
        { name: 'SMTP_PORT', value: string(smtpPort) }
        { name: 'SMTP_TLS', value: 'starttls' }
        { name: 'SMTP_USER', value: smtpUser }
        { name: 'SMTP_PASSWORD', value: empty(smtpUser) ? '' : secret(vault.name, 'smtp-password') }
        { name: 'MAIL_FROM_ADDRESS', value: mailFromAddress }
        { name: 'MAIL_FROM_NAME', value: mailFromName }
        { name: 'AI_PROVIDERS', value: 'fake' }
      ]
    }
  })
  dependsOn: [vaultRead, registryPull, exportsShare]
}

resource web 'Microsoft.Web/sites@2024-04-01' = {
  name: names.web
  location: location
  kind: 'app,linux,container'
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${identity.id}': {} } }
  properties: union(commonSite, {
    serverFarmId: plan.id
    siteConfig: {
      // Built with --build-arg API_URL=https://<api>.azurewebsites.net (README).
      linuxFxVersion: 'DOCKER|${registry.properties.loginServer}/trustline-web:${imageTag}'
      acrUseManagedIdentityCreds: true
      acrUserManagedIdentityID: identity.properties.clientId
      alwaysOn: true
      numberOfWorkers: 1
      healthCheckPath: '/api/v1/health'
      minTlsVersion: '1.2'
      ftpsState: 'Disabled'
      http20Enabled: true
      scmIpSecurityRestrictionsDefaultAction: 'Deny'
      appSettings: [
        { name: 'WEBSITES_PORT', value: '3000' }
        { name: 'WEBSITES_ENABLE_APP_SERVICE_STORAGE', value: 'false' }
      ]
    }
  })
  dependsOn: [registryPull]
}

resource apiLogs 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  scope: api
  name: 'logs'
  properties: {
    workspaceId: logs.id
    logs: [
      { category: 'AppServiceConsoleLogs', enabled: true }
      { category: 'AppServiceHTTPLogs', enabled: true }
      { category: 'AppServicePlatformLogs', enabled: true }
    ]
  }
}

resource webLogs 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  scope: web
  name: 'logs'
  properties: {
    workspaceId: logs.id
    logs: [
      { category: 'AppServiceConsoleLogs', enabled: true }
      { category: 'AppServiceHTTPLogs', enabled: true }
      { category: 'AppServicePlatformLogs', enabled: true }
    ]
  }
}

output registryLoginServer string = registry.properties.loginServer
output vaultName string = vault.name
output postgresHost string = pgHost
output apiHostName string = api.properties.defaultHostName
output webHostName string = web.properties.defaultHostName
output jobsSubnetId string = '${vnet.id}/subnets/jobs'
output identityId string = identity.id

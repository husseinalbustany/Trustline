// Parameters for main.bicep. No secret here: the database administrator's
// password is read from the admin vault by the deployment itself
// (az.getSecret; the deployer needs read access to that secret and the vault
// "enabledForTemplateDeployment", set by bootstrap.sh's README step).
using 'main.bicep'

param prefix = 'trustline'
param nameSuffix = 'CHANGEME'
param vaultName = 'trustline-kv-CHANGEME'
param adminVaultName = 'trustline-kva-CHANGEME'
param imageTag = 'CHANGE-ME'
param publicHostName = 'trustline.example.com'
param appServiceSku = 'P0v3'
param postgresSku = 'Standard_B2s'
param postgresTier = 'Burstable'
param postgresBackupDays = 35
param postgresGeoRedundantBackup = true
param smtpHost = ''
param smtpUser = ''
param mailFromAddress = ''
param logInteractiveDays = 90
param logTotalDays = 365
param postgresAdminPassword = az.getSecret('<subscription-id>', '<resource-group>', 'trustline-kva-CHANGEME', 'postgres-admin-password')

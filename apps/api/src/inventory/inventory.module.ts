import { Module } from '@nestjs/common';
import { InventoryCheck } from './inventory-check.service.js';
import { InventoryController } from './inventory.controller.js';
import { InventoryService } from './inventory.service.js';

/** The PCI inventory (docs/specs/pci-inventory.md): system components, keys and certificates. */
@Module({
  controllers: [InventoryController],
  providers: [InventoryService, InventoryCheck],
  exports: [InventoryService, InventoryCheck],
})
export class InventoryModule {}

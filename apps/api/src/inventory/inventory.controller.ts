import { Body, Controller, ForbiddenException, Get, HttpCode, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { AuthContext } from '../identity/auth.service.js';
import { covers } from '../identity/scope.js';
import { requireEverywhere, SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { parse, parseId } from '../training/input.js';
import {
  componentCreateSchema,
  componentListQuery,
  componentUpdateSchema,
  cryptoCreateSchema,
  cryptoListQuery,
  cryptoUpdateSchema,
  retireSchema,
} from './input.js';
import { InventoryService } from './inventory.service.js';

/**
 * Reading the inventory: `inventory.view`, or `inventory.manage` (who keeps
 * it reads it), for the whole organization.
 */
export const readsInventory = (auth: AuthContext) => covers(auth, 'inventory.view', null) || covers(auth, 'inventory.manage', null);

function requireReader(req: AuthedRequest) {
  if (!readsInventory(req.auth)) {
    throw new ForbiddenException({ code: 'missing_permission', permission: 'inventory.view' });
  }
}

/**
 * The PCI inventory (docs/specs/pci-inventory.md), module `inventory`:
 * system components, and keys and certificates. `inventory.view` reads it
 * and `inventory.manage` keeps it, both for the whole organization. Another
 * client's item is 404.
 */
@Controller('inventory')
@UseGuards(SessionGuard)
@ForModule('inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get('components')
  listComponents(@Query() query: unknown, @Req() req: AuthedRequest) {
    requireReader(req);
    return this.inventory.listComponents(req.auth, parse(componentListQuery, query));
  }

  @Get('components/:id')
  getComponent(@Param('id') id: string, @Req() req: AuthedRequest) {
    requireReader(req);
    return this.inventory.getComponent(req.auth, parseId(id));
  }

  @Post('components')
  createComponent(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'inventory.manage');
    return this.inventory.createComponent(req.auth, parse(componentCreateSchema, body));
  }

  @Patch('components/:id')
  updateComponent(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'inventory.manage');
    const componentId = parseId(id);
    return this.inventory.updateComponent(req.auth, componentId, parse(componentUpdateSchema, body));
  }

  @Post('components/:id/retire')
  @HttpCode(200)
  retireComponent(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'inventory.manage');
    const componentId = parseId(id);
    return this.inventory.retireComponent(req.auth, componentId, parse(retireSchema, body));
  }

  @Get('crypto')
  listCrypto(@Query() query: unknown, @Req() req: AuthedRequest) {
    requireReader(req);
    return this.inventory.listCrypto(req.auth, parse(cryptoListQuery, query));
  }

  @Get('crypto/:id')
  getCrypto(@Param('id') id: string, @Req() req: AuthedRequest) {
    requireReader(req);
    return this.inventory.getCrypto(req.auth, parseId(id));
  }

  @Post('crypto')
  createCrypto(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'inventory.manage');
    return this.inventory.createCrypto(req.auth, parse(cryptoCreateSchema, body));
  }

  @Patch('crypto/:id')
  updateCrypto(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'inventory.manage');
    const cryptoId = parseId(id);
    return this.inventory.updateCrypto(req.auth, cryptoId, parse(cryptoUpdateSchema, body));
  }

  @Post('crypto/:id/retire')
  @HttpCode(200)
  retireCrypto(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'inventory.manage');
    const cryptoId = parseId(id);
    return this.inventory.retireCrypto(req.auth, cryptoId, parse(retireSchema, body));
  }
}

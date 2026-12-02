import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { type ClientInput, clientInputSchema } from '@quittance/shared';
import type { SessionClaims } from '../auth/auth.service';
import { Session, SessionGuard } from '../auth/session.guard';
import { ZodPipe } from '../common/zod.pipe';
import type { Client } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface ClientDto {
  id: string;
  name: string;
  email: string | null;
  company: string | null;
  address: string | null;
  archived: boolean;
  createdAt: string;
}

const MAX_CLIENTS_PER_PAGE = 500;

@Controller('clients')
@UseGuards(SessionGuard)
export class ClientsController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Get()
  async list(
    @Session() session: SessionClaims,
    @Query('includeArchived') includeArchived?: string,
  ): Promise<ClientDto[]> {
    const clients = await this.prisma.client.findMany({
      where: {
        ownerId: session.userId,
        ...(includeArchived === 'true' ? {} : { archivedAt: null }),
      },
      orderBy: { name: 'asc' },
      take: MAX_CLIENTS_PER_PAGE,
    });
    return clients.map(toClientDto);
  }

  @Post()
  async create(
    @Session() session: SessionClaims,
    @Body(new ZodPipe(clientInputSchema)) body: ClientInput,
  ): Promise<ClientDto> {
    const client = await this.prisma.client.create({ data: { ...body, ownerId: session.userId } });
    return toClientDto(client);
  }

  @Get(':id')
  async get(@Session() session: SessionClaims, @Param('id') id: string): Promise<ClientDto> {
    return toClientDto(await this.findOwned(session.userId, id));
  }

  @Patch(':id')
  async update(
    @Session() session: SessionClaims,
    @Param('id') id: string,
    @Body(new ZodPipe(clientInputSchema)) body: ClientInput,
  ): Promise<ClientDto> {
    await this.findOwned(session.userId, id);
    return toClientDto(await this.prisma.client.update({ where: { id }, data: body }));
  }

  /** Archives rather than deletes, so issued invoices keep their client link. */
  @Delete(':id')
  @HttpCode(204)
  async archive(@Session() session: SessionClaims, @Param('id') id: string): Promise<void> {
    await this.findOwned(session.userId, id);
    await this.prisma.client.update({ where: { id }, data: { archivedAt: new Date() } });
  }

  private async findOwned(ownerId: string, id: string): Promise<Client> {
    const client = await this.prisma.client.findFirst({ where: { id, ownerId } });
    if (!client) throw new NotFoundException('client not found');
    return client;
  }
}

export function toClientDto(client: Client): ClientDto {
  return {
    id: client.id,
    name: client.name,
    email: client.email,
    company: client.company,
    address: client.address,
    archived: client.archivedAt !== null,
    createdAt: client.createdAt.toISOString(),
  };
}

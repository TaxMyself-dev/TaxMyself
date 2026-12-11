import { BadRequestException, ConflictException, Injectable, NotFoundException, ForbiddenException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Clients } from "./clients.entity";
import { EntityManager, Repository } from "typeorm";
import { CreateClientDto } from "./create-client.dto";
import { UpdateClientDto } from "./update-client.dto";
import { Business } from "../business/business.entity";

@Injectable()
export class ClientsService {

  constructor(
    @InjectRepository(Clients,)
    private clientsRepo: Repository<Clients>,
    @InjectRepository(Business)
    private businesses: Repository<Business>,
  ) { }

  async businessScope(userId: string, businessNumber: string) {
    if (!userId) throw new ForbiddenException('Customer owner required');
    if (typeof businessNumber !== 'string' || !businessNumber.trim()) {
      throw new BadRequestException('Customer business required');
    }
    const business = await this.businesses.findOneBy({ firebaseId: userId, businessNumber });
    if (!business?.businessNumber) throw new ForbiddenException('Customer business unavailable');
    return { userId, businessNumber: business.businessNumber };
  }

  async addClient(clientData: CreateClientDto, userId: string, businessNumber: string, manager?: EntityManager) {
    const scope = await this.businessScope(userId, businessNumber);
    const repo = manager ? manager.getRepository(Clients) : this.clientsRepo;
    const {id, phone, email, address} = clientData;
    const newClient = repo.create({ ...scope, id, phone, email, address, name: clientData.name.trim() });
    try {
      return await repo.insert(newClient);
    } catch (error) {
      if (error?.driverError?.code === 'ER_DUP_ENTRY') throw new ConflictException('Client already exists');
      throw error;
    }
  }

  async getClients(userId: string, businessNumber: string) {
    return this.clientsRepo.find({ where: await this.businessScope(userId, businessNumber) });
  }

  async updateClient(userId: string, businessNumber: string, clientRowId: number, updateClientDto: UpdateClientDto) {
    const scope = await this.businessScope(userId, businessNumber);
    try {
      const client = await this.clientsRepo.findOne({ where: { ...scope, clientRowId } });
      if (!client) {
        throw new NotFoundException('Client not found');
      }
      const { name, id, phone, email, address } = updateClientDto;
      const changes = Object.fromEntries(
        Object.entries({ name, id, phone, email, address })
          .filter(([, value]) => value !== undefined)
          .map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value]),
      );
      if (Object.keys(changes).length) {
        const result = await this.clientsRepo.update({ ...scope, clientRowId }, changes);
        if (!result.affected) throw new NotFoundException('Client not found');
      }
      return { ...client, ...changes };
    } catch (error) {
      if (error?.driverError?.code === 'ER_DUP_ENTRY') throw new ConflictException('Client already exists');
      throw error;
    }
  }

  async deleteClient(userId: string, businessNumber: string, clientRowId: number) {
    const scope = await this.businessScope(userId, businessNumber);
    const result = await this.clientsRepo.delete({ ...scope, clientRowId });
    if (!result.affected) throw new NotFoundException('Client not found');
    return result;
  }
}

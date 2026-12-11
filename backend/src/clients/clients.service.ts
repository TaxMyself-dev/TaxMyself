import { HttpException, HttpStatus, Injectable, NotFoundException, ForbiddenException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Clients } from "./clients.entity";
import { EntityManager, Repository } from "typeorm";
import { CreateClientDto } from "./create-client.dto";
import { UpdateClientDto } from "./update-client.dto";

@Injectable()
export class ClientsService {

  constructor(
    @InjectRepository(Clients,)
    private clientsRepo: Repository<Clients>,
  ) { }

  async addClient(clientData: CreateClientDto, userId: string, manager?: EntityManager) {
    if (!userId) throw new ForbiddenException('Customer owner required');
    const repo = manager ? manager.getRepository(Clients) : this.clientsRepo;
    const {id, phone, email, address} = clientData;
    const newClient = repo.create({id, phone, email, address, businessNumber: '', name: clientData.name.trim()});
    newClient.userId = userId;
    try {
      const client = await repo.findOne({ where: { userId: userId, name: clientData.name.trim() } });
      
      if (client) {
        throw new HttpException('Client already exists', HttpStatus.CONFLICT);
      }
      
      const savedClient = await repo.insert(newClient);
      if (!savedClient) {
        
        throw new HttpException('Something went wrong. Client not saved', HttpStatus.INTERNAL_SERVER_ERROR);
      }
      return savedClient
    }
    catch (error) {
      throw error;
    }
  }

  async getClients(userId: string, _legacyBusinessNumber?: string) {
    if (!userId) throw new ForbiddenException("Customer owner required");
    try {
      const clients = await this.clientsRepo.find({ where: { userId } });

      // Return empty array if no clients found instead of throwing error
      if (!clients || clients.length === 0) {
        return [];
      }
      return clients;

    }
    catch (error) {
      throw error;
    }
  }

  async updateClient(userId: string, clientRowId: number, updateClientDto: UpdateClientDto) {
    try {
      const client = await this.clientsRepo.findOne({ where: { userId, clientRowId } });
      if (!client) {
        throw new NotFoundException('Client not found');
      }
      const { name, id, phone, email, address } = updateClientDto;
      for (const [key, value] of Object.entries({name, id, phone, email, address})) {
        if (value !== undefined) client[key] = typeof value === 'string' ? value.trim() : value;
      }
      return await this.clientsRepo.save(client);
    } catch (error) {
      throw error;
    }
  }

  async deleteClient(userId: string, clientRowId: number) {
    try {
      const client = await this.clientsRepo.findOne({ where: { userId, clientRowId } });

      if (!client) {
        throw new NotFoundException('Client not found');
      }
      const deletedClient = await this.clientsRepo.delete({ clientRowId });
      if (!deletedClient) {
        throw new HttpException('Error in delete client', HttpStatus.INTERNAL_SERVER_ERROR);
      }
      return deletedClient;
    }
    catch (error) {
      throw error;
    }
  }
}
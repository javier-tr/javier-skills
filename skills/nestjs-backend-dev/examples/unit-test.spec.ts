// Service unit test — Mongoose model mock pattern
import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { NotFoundException } from '@nestjs/common';
import { Model } from 'mongoose';
import { OrdersService } from './orders.service';
import { Order } from './order.schema';

const mockOrder = {
  _id: '507f1f77bcf86cd799439011',
  userId: 'user1',
  status: 'CREATED',
  products: [],
  createdAt: new Date(),
};

const createModelMock = () => ({
  find: jest.fn(),
  findOne: jest.fn(),
  findById: jest.fn(),
  findByIdAndUpdate: jest.fn(),
  findByIdAndDelete: jest.fn(),
  create: jest.fn(),
  countDocuments: jest.fn(),
});

describe('OrdersService', () => {
  let service: OrdersService;
  let orderModel: ReturnType<typeof createModelMock>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        {
          provide: getModelToken(Order.name),
          useValue: createModelMock(),
        },
      ],
    }).compile();

    service = module.get<OrdersService>(OrdersService);
    orderModel = module.get(getModelToken(Order.name));
  });

  afterEach(() => jest.clearAllMocks());

  describe('findById', () => {
    it('returns order when found', async () => {
      orderModel.findById.mockResolvedValue(mockOrder);

      const result = await service.findById(mockOrder._id);

      expect(orderModel.findById).toHaveBeenCalledWith(mockOrder._id);
      expect(result).toEqual(mockOrder);
    });

    it('throws NotFoundException when not found', async () => {
      orderModel.findById.mockResolvedValue(null);

      await expect(service.findById('nonexistent')).rejects.toThrow(NotFoundException);
    });
  });

  describe('findByUser', () => {
    it('returns all orders for user', async () => {
      const orders = [mockOrder, { ...mockOrder, _id: '2' }];
      orderModel.find.mockResolvedValue(orders);

      const result = await service.findByUser('user1');

      expect(orderModel.find).toHaveBeenCalledWith({ userId: 'user1' });
      expect(result).toHaveLength(2);
    });

    it('returns empty array when user has no orders', async () => {
      orderModel.find.mockResolvedValue([]);

      const result = await service.findByUser('user1');

      expect(result).toEqual([]);
    });
  });

  describe('create', () => {
    it('creates order with provided data', async () => {
      const dto = { userId: 'user1', products: ['p1', 'p2'] };
      orderModel.create.mockResolvedValue({ _id: 'new', ...dto, status: 'CREATED' });

      const result = await service.create(dto);

      expect(orderModel.create).toHaveBeenCalledWith(dto);
      expect(result.status).toBe('CREATED');
    });
  });

  describe('updateStatus', () => {
    it('updates order status', async () => {
      const updated = { ...mockOrder, status: 'CONFIRMED' };
      orderModel.findByIdAndUpdate.mockResolvedValue(updated);

      const result = await service.updateStatus(mockOrder._id, 'CONFIRMED');

      expect(orderModel.findByIdAndUpdate).toHaveBeenCalledWith(
        mockOrder._id,
        { status: 'CONFIRMED' },
        { new: true },
      );
      expect(result.status).toBe('CONFIRMED');
    });

    it('throws NotFoundException when order not found during update', async () => {
      orderModel.findByIdAndUpdate.mockResolvedValue(null);

      await expect(
        service.updateStatus('nonexistent', 'CONFIRMED'),
      ).rejects.toThrow(NotFoundException);
    });
  });
});

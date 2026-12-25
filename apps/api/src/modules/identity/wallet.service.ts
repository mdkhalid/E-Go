import { Injectable } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { PrismaService } from "../../shared/prisma/prisma.service.js";

@Injectable()
export class WalletService {
  constructor(private readonly prisma: PrismaService) {}

  /** Get or create wallet for a user */
  async getOrCreateWallet(userId: string, ownerRole: "RIDER" | "DRIVER") {
    const wallet = await this.prisma.wallet.findFirst({
      where: { ownerId: userId, ownerRole },
    });
    if (wallet) return { wallet };

    const created = await this.prisma.wallet.create({
      data: { ownerId: userId, ownerRole, balancePaise: 0 },
    });
    return { wallet: created };
  }

  /** Add credit to wallet (paise) */
  async creditWallet(userId: string, ownerRole: "RIDER" | "DRIVER", amountPaise: number, reason: string) {
    const wallet = await this.prisma.wallet.findFirst({
      where: { ownerId: userId, ownerRole },
    });
    if (!wallet) throw new ApiError("NOT_FOUND", "Wallet not found");

    const newBalance = (wallet.balancePaise ?? 0) + amountPaise;
    const updated = await this.prisma.wallet.update({
      where: { id: wallet.id },
      data: { balancePaise: newBalance },
    });
    return { wallet: updated, amountPaise, reason };
  }

  /** Debit from wallet (paise) - returns success/failure */
  async debitWallet(userId: string, ownerRole: "RIDER" | "DRIVER", amountPaise: number, reason: string) {
    const wallet = await this.prisma.wallet.findFirst({
      where: { ownerId: userId, ownerRole },
    });
    if (!wallet) throw new ApiError("NOT_FOUND", "Wallet not found");

    if ((wallet.balancePaise ?? 0) < amountPaise) {
      throw new ApiError("INSUFFICIENT_FUNDS", "Insufficient wallet balance");
    }

    const newBalance = (wallet.balancePaise ?? 0) - amountPaise;
    const updated = await this.prisma.wallet.update({
      where: { id: wallet.id },
      data: { balancePaise: newBalance },
    });
    return { wallet: updated, amountPaise, reason };
  }
}
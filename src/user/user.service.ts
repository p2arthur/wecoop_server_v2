import { Injectable } from '@nestjs/common';
import algosdk from 'algosdk';
import axios from 'axios';
import { usableAssetsList } from 'src/data/usableAssetList';
import { AssetId } from 'src/enums/AssetId';
import { FollowService } from 'src/follow/follow.service';
import { UserInterface } from 'src/interfaces/UserInterface';
import { UserNfdInterface } from 'src/interfaces/UserNfd';

// Cache configuration
const CACHE_TTL = 30000; // 30 seconds cache
const NFD_CACHE_TTL = 300000; // 5 minutes for NFD data
const MAX_RETRIES = 2;
const RETRY_DELAY = 500; // ms

interface CacheEntry<T> {
  data: T;
  timestamp: number;
}

@Injectable()
export class UserService {
  public userData: UserInterface = {
    address: '',
    avatar: '',
    nfd: { name: '', avatar: '' },
    balance: {},
    followTargets: [],
  };

  private algodClient = new algosdk.Algodv2(
    process.env.ALGOD_TOKEN,
    process.env.ALGOD_SERVER,
    process.env.ALGOD_PORT,
  );

  // In-memory caches
  private balanceCache = new Map<string, CacheEntry<{ [key: string]: number }>>();
  private nfdCache = new Map<string, CacheEntry<UserNfdInterface>>();
  private assetDecimalsCache = new Map<number, number>();

  //----------------------------------------------------------------------------
  constructor(private followServices: FollowService) {
    this.initializeAssetDecimals();
  }

  //----------------------------------------------------------------------------
  private async initializeAssetDecimals() {
    // Pre-cache asset decimals to avoid repeated API calls
    for (const asset of usableAssetsList) {
      try {
        const { params } = await this.algodClient
          .getAssetByID(asset.assetId)
          .do();
        this.assetDecimalsCache.set(asset.assetId, params.decimals);
      } catch (error) {
        // Set default decimals for known assets
        if (asset.assetId === 0) {
          this.assetDecimalsCache.set(0, 6); // ALGO has 6 decimals
        } else {
          console.error(`Failed to cache decimals for asset ${asset.assetId}`);
        }
      }
    }
  }

  //----------------------------------------------------------------------------
  private isCacheValid<T>(entry: CacheEntry<T> | undefined, ttl: number): boolean {
    if (!entry) return false;
    return Date.now() - entry.timestamp < ttl;
  }

  //----------------------------------------------------------------------------
  private async retryWithBackoff<T>(
    fn: () => Promise<T>,
    retries: number = MAX_RETRIES,
  ): Promise<T | null> {
    for (let i = 0; i <= retries; i++) {
      try {
        return await fn();
      } catch (error) {
        if (i === retries) {
          return null;
        }
        await new Promise(resolve => setTimeout(resolve, RETRY_DELAY * (i + 1)));
      }
    }
    return null;
  }

  //----------------------------------------------------------------------------
  private resetUserData() {
    this.userData = {
      address: '',
      avatar: '',
      nfd: { name: '', avatar: '' },
      balance: {},
      followTargets: [],
    };
  }

  //----------------------------------------------------------------------------
  private setUserData({
    address,
    avatar,
    nfd,
    balance,
    followTargets,
  }: UserInterface) {
    this.resetUserData();
    const user = { address, avatar, nfd, balance, followTargets };

    this.userData = user;

    return this.userData;
  }

  //----------------------------------------------------------------------------
  private async getUserBalance(walletAddress: string) {
    try {
      // Check cache first
      const cachedBalance = this.balanceCache.get(walletAddress);
      if (this.isCacheValid(cachedBalance, CACHE_TTL)) {
        return cachedBalance.data;
      }

      const userBalances: { [key: string]: number } = {};

      // Fetch balances for all assets concurrently with better error handling
      const balancePromises = usableAssetsList.map(async (asset) => {
        const key = asset.assetId;

        const result = await this.retryWithBackoff(async () => {
          const { data } = await axios.get(
            `https://mainnet-idx.algonode.cloud/v2/accounts/${walletAddress}/assets?asset-id=${asset.assetId}&include-all=false`,
            {
              timeout: 5000, // 5 second timeout
            },
          );

          // Use cached decimals instead of fetching each time
          let assetDecimals = this.assetDecimalsCache.get(asset.assetId);
          if (assetDecimals === undefined) {
            // Fallback: fetch and cache if not available
            const { params } = await this.algodClient
              .getAssetByID(asset.assetId)
              .do();
            assetDecimals = params.decimals;
            this.assetDecimalsCache.set(asset.assetId, assetDecimals);
          }

          if (data.assets.length === 0 || !data.assets[0]) {
            return { key, balance: 0 };
          } else {
            const balance = parseFloat(
              String(
                (data.assets[0].amount / 10 ** assetDecimals).toFixed(2),
              ),
            );
            return { key, balance };
          }
        });

        if (result) {
          return result;
        } else {
          // Silent failure - just return 0 balance
          return { key, balance: 0 };
        }
      });

      const results = await Promise.all(balancePromises);
      
      // Build balance object from results
      results.forEach(({ key, balance }) => {
        userBalances[key] = balance;
      });

      // Cache the results
      this.balanceCache.set(walletAddress, {
        data: userBalances,
        timestamp: Date.now(),
      });

      return userBalances;
    } catch (error) {
      console.error('Error fetching user balances:', error.message);
      return {};
    }
  }
  //----------------------------------------------------------------------------

  //----------------------------------------------------------------------------
  public async getUserData(walletAddress: string) {
    const userBalance = await this.getUserBalance(walletAddress);
    const nfd = await this.getUserNfd(walletAddress);
    const followTargets = await this.getUserFollowTargets(walletAddress);

    const userData: UserInterface = {
      address: walletAddress,
      avatar: nfd.avatar || null,
      nfd: nfd,
      balance: userBalance,
      followTargets,
    };

    this.setUserData(userData);

    return this.userData;
  }
  //----------------------------------------------------------------------------

  public async getUserFollowTargets(walletAddress: string) {
    const data =
      await this.followServices.getFollowTargetsByAddress(walletAddress);
    return data;
  }

  //----------------------------------------------------------------------------
  private async getUserNfd(walletAddress: string) {
    // Check cache first
    const cachedNfd = this.nfdCache.get(walletAddress);
    if (this.isCacheValid(cachedNfd, NFD_CACHE_TTL)) {
      return cachedNfd.data;
    }

    let userNfd: UserNfdInterface = { name: null, avatar: null };

    const result = await this.retryWithBackoff(async () => {
      const { data } = await axios.get(
        `https://api.nf.domains/nfd/lookup?address=${walletAddress}&view=thumbnail&allowUnverified=true`,
        {
          timeout: 5000, // 5 second timeout
        },
      );

      const userNfdData = data[walletAddress];
      const nfdName = userNfdData?.name || null;
      const nfdAvatar = userNfdData?.properties?.userDefined?.avatar || null;

      return { name: nfdName, avatar: nfdAvatar };
    });

    if (result) {
      userNfd = result;
    }

    // Cache the results (even if null)
    this.nfdCache.set(walletAddress, {
      data: userNfd,
      timestamp: Date.now(),
    });

    return userNfd;
  }
}

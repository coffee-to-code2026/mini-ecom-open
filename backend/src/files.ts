import {
  BadRequestException,
  ConflictException,
  Controller,
  Get,
  Header,
  NotFoundException,
  ForbiddenException,
  Injectable,
  Param,
  ParseFilePipeBuilder,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiParam, ApiTags } from '@nestjs/swagger';
import { mkdir, open, readFile, unlink, stat } from 'node:fs/promises';
import type { Prisma } from '@prisma/client';
import { PrismaService } from './prisma.service';
import { join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { CurrentUser, Profile, SessionGuard } from './auth';
import { ShopConfig } from './config';

export const mockDirectory = resolve(__dirname, '../../miniprogram/assets/mock');
const maxBytes = 5 * 1024 * 1024;
const purposes = ['avatar', 'catalog', 'comment', 'evidence', 'transfer'];

// 验证固定码的 PNG 签名、分块完整性和校验和，避免把截断文件固化到新订单。
function isPng(bytes: Buffer) {
  if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return false;
  let hasData = false;
  for (let offset = 8; offset + 12 <= bytes.length; ) {
    const size = bytes.readUInt32BE(offset);
    const end = offset + 8 + size;
    if (
      end + 4 > bytes.length ||
      crc32(bytes.subarray(offset + 4, end)) !== bytes.readUInt32BE(end)
    )
      return false;
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    if (offset === 8 && (type !== 'IHDR' || size !== 13)) return false;
    if (type === 'IDAT' && size) hasData = true;
    if (type === 'IEND') return hasData && !size && end + 4 === bytes.length;
    offset = end + 4;
  }
  return false;
}

export function codeHash(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex');
}

export async function snapshotTransferCode(tx: Prisma.TransactionClient, uploads: string) {
  const handle = await open(join(uploads, 'transfer.png'), 'r').catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!handle) return;
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > maxBytes)
      throw new ConflictException('收款码须为不超过 5 MiB 的 PNG 文件');
    const png = await handle.readFile();
    if (png.length > maxBytes || !isPng(png))
      throw new ConflictException('收款码图片无效，请联系商家');
    const hash = codeHash(png);
    await tx.transferCode.createMany({ data: [{ hash, png }], skipDuplicates: true });
    return hash;
  } finally {
    await handle.close();
  }
}

const imagePipe = new ParseFilePipeBuilder()
  .addFileTypeValidator({
    fileType: /^image\/(png|jpeg|webp)$/,
    overrideMimeType: true,
    errorMessage: '请上传 PNG、JPEG 或 WebP 图片',
  })
  .build();

@Injectable()
export class Images {
  constructor(private config: ShopConfig, private db: PrismaService) {}

  async save(file: { buffer: Buffer; mimetype: string }, purpose: string, user: Profile) {
    if (!purposes.includes(purpose)) throw new BadRequestException('未知图片用途');
    if (purpose === 'catalog' && user.role !== 'admin')
      throw new ForbiddenException('需要店长权限');
    const folder = purpose === 'avatar' ? 'avatar/' + user.id : purpose;
    const id = randomUUID();
    const key = folder + '/' + id + '.' + file.mimetype.split('/')[1];
    await mkdir(join(this.config.uploads, folder), { recursive: true, mode: 0o700 });
    const path = join(this.config.uploads, key);
    const handle = await open(path, 'wx', 0o600);
    try {
      try {
        await handle.writeFile(file.buffer);
      } finally {
        await handle.close();
      }
      if (purpose === 'comment' || purpose === 'evidence' || purpose === 'transfer') {
        await this.db.tradeImage.create({
          data: { id, userId: user.id, purpose, path: key, mimeType: file.mimetype },
        });
      }
    } catch (error) {
      await unlink(path);
      throw error;
    }
    if (purpose === 'evidence' || purpose === 'transfer')
      return { key: id, url: '/api/v1/files/' + purpose + '/' + id };
    return { key, url: '/uploads/' + key };
  }

  async privateImage(id: string, user: Profile, purpose: 'evidence' | 'transfer') {
    const manager = user.role === 'admin';
    const file = await this.db.tradeImage.findUniqueOrThrow({
      where: {
        id,
        purpose,
        user: { tenant: this.config.tenant },
        userId: manager ? undefined : user.id,
        transfer:
          manager && purpose === 'transfer'
            ? { order: { user: { tenant: this.config.tenant } } }
            : undefined,
      },
    });
    const bytes = await readFile(join(this.config.uploads, file.path)).catch((error) => {
      if (error.code === 'ENOENT') throw new NotFoundException('凭证图片不存在');
      throw error;
    });
    return { mimeType: file.mimeType, base64: bytes.toString('base64') };
  }

  async checkTrade(
    tx: Prisma.TransactionClient,
    userId: string,
    purpose: 'comment' | 'evidence' | 'transfer',
    images: string[]
  ) {
    if (!images.length) return;
    const selector =
      purpose !== 'comment'
        ? { id: { in: images } }
        : {
            path: {
              in: images.map((url) =>
                url.startsWith('/uploads/comment/') ? url.slice('/uploads/'.length) : ''
              ),
            },
          };
    const files = await tx.tradeImage.findMany({
      where: { ...selector, userId, user: { tenant: this.config.tenant }, purpose },
    });
    if (files.length !== new Set(images).size) throw new NotFoundException('图片不存在或用途不符');
    for (const file of files) {
      if (file.afterSaleId) throw new ConflictException('凭证已绑定其他售后');
      await this.requireFile(join(this.config.uploads, file.path));
    }
  }

  async check(url: string, owner?: string) {
    const sample = /^\/assets\/mock\/([\w.-]+\.png)$/.exec(url);
    const upload = /^\/uploads\/(catalog|avatar\/[a-f0-9-]+)\/[a-f0-9-]+\.(png|jpeg|webp)$/.exec(
      url
    );
    if (!sample && !upload) throw new BadRequestException('图片路径无效');
    if (upload && upload[1] !== (owner ? 'avatar/' + owner : 'catalog')) {
      throw new ForbiddenException('图片用途或归属不匹配');
    }
    const path = sample
      ? join(mockDirectory, sample[1])
      : join(this.config.uploads, url.slice('/uploads/'.length));
    await this.requireFile(path);
  }

  private async requireFile(path: string) {
    const info = await stat(path).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!info?.isFile()) throw new BadRequestException('图片不存在');
  }
}

@ApiTags('图片')
@ApiBearerAuth()
@UseGuards(SessionGuard)
@Controller('files')
export class FileController {
  constructor(private images: Images) {}

  @Get('evidence/:id')
  @Header('Cache-Control', 'private, no-store')
  evidence(@Param('id') id: string, @CurrentUser() user: Profile) {
    return this.images.privateImage(id, user, 'evidence');
  }

  @Get('transfer/:id')
  @Header('Cache-Control', 'private, no-store')
  transfer(@Param('id') id: string, @CurrentUser() user: Profile) {
    return this.images.privateImage(id, user, 'transfer');
  }

  @Post(':purpose')
  @ApiParam({ name: 'purpose', enum: purposes })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: maxBytes, files: 1, fields: 0 } }))
  upload(
    @Param('purpose') purpose: string,
    @UploadedFile(imagePipe) file: { buffer: Buffer; mimetype: string },
    @CurrentUser() user: Profile
  ) {
    return this.images.save(file, purpose, user);
  }
}

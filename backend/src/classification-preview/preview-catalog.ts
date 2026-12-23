import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { CatalogService } from '../bookkeeping/catalog.service';
import { CatalogContextService } from '../bookkeeping/catalog-context.service';
import { ApprovalStatus } from '../enum';
import { CategoryOption } from './category-preview.domain';
@Injectable()
export class PreviewCatalog {
  constructor(
    private readonly catalog: CatalogService,
    private readonly contexts: CatalogContextService,
  ) {}
  async read(owner: string, business: string): Promise<CategoryOption[]> {
    const context = await this.contexts.forUser(owner, business);
    const rows = await this.catalog.getMergedExpenseCatalog(context);
    return rows
      .filter((r) => r.approvalStatus !== ApprovalStatus.REJECTED)
      .map((r) => ({
        revision: createHash('sha256').update(JSON.stringify(r)).digest('hex'),
        subCategoryId: r.id,
        categoryId: r.categoryId,
        categoryName: r.category.name,
        subCategoryName: r.name,
        isPrivate: !!r.isPrivate,
        mappingStatus: r.isPrivate
          ? ('private' as const)
          : r.approvalStatus === ApprovalStatus.APPROVED && r.account?.isActive
          ? ('ready' as const)
          : ('missing_mapping' as const),
        reportScope: r.account?.reportScope ?? null,
        ...(r.systemKey === 'ANNUAL_UNSPECIFIED_DEPOSIT' && { unspecifiedAnnualDeposit: true }),
      }))
      .sort((a, b) => a.subCategoryId - b.subCategoryId);
  }
}

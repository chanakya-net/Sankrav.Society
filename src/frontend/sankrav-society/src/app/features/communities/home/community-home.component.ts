import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  computed,
  inject,
  signal,
  type OnInit,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { LucideChevronRight, LucidePencil } from '@lucide/angular';
import { IbButtonDirective, IbErrorBannerComponent, IbTagComponent } from '@sankrav.society/ui';
import { map } from 'rxjs';
import type { HasUnsavedWork } from '../communities.guards';
import { CommunitiesStore } from '../communities.store';
import { CommunityRoleTagsComponent } from '../shared/community-role-tags.component';
import { CommunityRenameDialogComponent } from './community-rename-dialog.component';

@Component({
  selector: 'app-community-home',
  standalone: true,
  imports: [
    RouterLink,
    TranslocoDirective,
    IbButtonDirective,
    IbErrorBannerComponent,
    IbTagComponent,
    CommunityRoleTagsComponent,
    CommunityRenameDialogComponent,
    LucideChevronRight,
    LucidePencil,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:beforeunload)': 'onBeforeUnload($event)',
  },
  templateUrl: './community-home.component.html',
  styleUrl: './community-home.component.scss',
})
export class CommunityHomeComponent implements OnInit, HasUnsavedWork {
  protected readonly store = inject(CommunitiesStore);
  private readonly route = inject(ActivatedRoute);
  private readonly injector = inject(Injector);

  protected readonly renameOpen = signal(false);
  protected readonly renameDirty = signal(false);
  protected readonly detail = computed(() => this.store.activeDetail());

  protected readonly createReturnState = computed(() => {
    const current = this.detail();
    return current ? { returnTo: `/app/communities/${current.id}` } : { returnTo: '/app/communities' };
  });

  ngOnInit(): void {
    const id$ = this.route.paramMap.pipe(
      map(params => {
        this.renameOpen.set(false);
        this.renameDirty.set(false);
        return params.get('id');
      }),
    );
    this.store.loadDetail(id$, { injector: this.injector });
  }

  isSaving(): boolean {
    return this.store.renameStatus() === 'submitting';
  }

  isDirty(): boolean {
    return this.renameOpen() && this.renameDirty();
  }

  discardMessageKey(): string {
    return 'communities.confirm.discardRenameMessage';
  }

  clearUnsavedWork(): void {
    this.renameOpen.set(false);
    this.renameDirty.set(false);
    this.store.clearRenameState();
  }

  protected onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.isSaving() || this.isDirty()) {
      event.preventDefault();
    }
  }

  protected openRename(): void {
    if (!this.store.canRename()) {
      return;
    }
    this.renameDirty.set(false);
    this.renameOpen.set(true);
  }

  protected closeRename(): void {
    this.renameOpen.set(false);
    this.renameDirty.set(false);
  }

  protected retry(): void {
    const currentId = this.route.snapshot.paramMap.get('id');
    if (currentId) {
      this.store.loadDetail(currentId);
    }
  }
}

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import App from './App';
import { __resetDatabaseForTests } from './db/storage';
beforeEach(async () => {
  await __resetDatabaseForTests();
});

describe('应用集成流程（示例《雾灯塔》）', () => {
  it('发布 → BFS/IDDFS 验证 4 步 → 玩家回放至结局 → 存档 → 改稿后验证标记过期', async () => {
    render(<App />);

    // 1. 首页载入示例
    fireEvent.click(screen.getByRole('button', { name: '载入示例《雾灯塔》' }));
    expect(await screen.findByRole('img', { name: '故事场景连线图' })).toBeTruthy();

    // 2. 发布快照（样例工程校验零错误）
    fireEvent.click(screen.getByRole('button', { name: '发布快照' }));
    expect(await screen.findByText(/已发布 v1 不可变快照/)).toBeTruthy();

    // 3. 进入验证页，先跑 BFS
    fireEvent.click(screen.getByRole('button', { name: '可达性验证' }));
    fireEvent.click(screen.getByRole('button', { name: '开始验证搜索' }));
    expect(await screen.findByText('可达 · 最少 4 步')).toBeTruthy();
    expect(screen.getByText('BFS')).toBeTruthy();
    expect(screen.getByText(/累计展开状态数/)).toBeTruthy();
    expect(screen.getByText(/峰值同时保存状态数/)).toBeTruthy();
    // 路线见证恰有 4 步
    expect(screen.getAllByText(/^第 \d 步$/)).toHaveLength(4);

    // 4. 切换 IDDFS 重跑：同样 4 步，并展示逐轮展开
    fireEvent.click(screen.getByRole('button', { name: 'IDDFS 逐深加深' }));
    fireEvent.click(screen.getByRole('button', { name: '开始验证搜索' }));
    expect(await screen.findByText('可达 · 最少 4 步')).toBeTruthy();
    expect(screen.getByText('IDDFS 各深度轮次展开数')).toBeTruthy();

    // 5. 一键回放：跳到玩家视图并进入回放模式
    fireEvent.click(screen.getByRole('button', { name: /一键在玩家视图按快照回放/ }));
    expect(await screen.findByText('验证路线回放模式')).toBeTruthy();

    // 6. 逐步播放 4 次，每步都展示条件与效果
    for (let i = 1; i <= 4; i += 1) {
      const stepBtn = await screen.findByRole('button', { name: new RegExp(`回放第 ${i} 步`) });
      expect(within(stepBtn).getByText(/条件：/)).toBeTruthy();
      expect(within(stepBtn).getByText(/效果：/)).toBeTruthy();
      fireEvent.click(stepBtn);
    }
    expect(await screen.findByText('路线回放完毕，已到达验证的目标结局。')).toBeTruthy();
    // 结局场景不再提供可执行选择
    expect(screen.queryByRole('button', { name: /回放第/ })).toBeNull();
    expect(screen.getByText('结局场景不再提供可执行选择。可重新开始或读取存档。')).toBeTruthy();

    // 7. 保存进度：存档绑定快照与完整状态
    fireEvent.click(screen.getByRole('button', { name: '保存进度' }));
    expect(await screen.findByText(/进度已保存/)).toBeTruthy();
    expect(await screen.findByText('绑定匹配')).toBeTruthy();

    // 8. 验证中改稿：重跑搜索后修改草稿，回到验证页应提示结果过期
    fireEvent.click(screen.getByRole('button', { name: '可达性验证' }));
    fireEvent.click(await screen.findByRole('button', { name: '开始验证搜索' }));
    await screen.findByText('可达 · 最少 4 步');
    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    const titleInput = screen.getByRole('textbox', { name: '作品标题' });
    fireEvent.change(titleInput, { target: { value: '雾灯塔（修订稿）' } });
    fireEvent.click(screen.getByRole('button', { name: '可达性验证' }));
    expect(await screen.findByText(/草稿在本次搜索之后被修改过/)).toBeTruthy();
  }, 30000);

  it('草稿与已发布作品隔离：发布后改草稿，玩家仍进入旧快照', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '载入示例《雾灯塔》' }));
    await screen.findByRole('img', { name: '故事场景连线图' });
    fireEvent.click(screen.getByRole('button', { name: '发布快照' }));
    await screen.findByText(/已发布 v1 不可变快照/);

    // 玩家进入快照
    fireEvent.click(screen.getByRole('button', { name: '玩家试玩' }));
    fireEvent.click(await screen.findByRole('button', { name: '进入' }));
    expect(await screen.findByTestId('player-scene-title')).toBeTruthy();
    expect(screen.getByTestId('player-scene-title').textContent).toContain('雾锁村口');

    // 回编辑页改草稿标题并再次发布 v2
    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    fireEvent.change(screen.getByRole('textbox', { name: '作品标题' }), { target: { value: '全新书名' } });
    fireEvent.click(screen.getByRole('button', { name: '发布快照' }));
    await screen.findByText(/已发布 v2 不可变快照/);

    // 发布页显示 v1 快照内容保持旧标题
    fireEvent.click(screen.getByRole('button', { name: /发布与作品/ }));
    const publishPanel = await screen.findByText('本作品的已发布快照（2）');
    expect(publishPanel).toBeTruthy();
    expect(screen.getByText('草稿已改动，快照保持旧内容')).toBeTruthy();

    // 玩家视图的 v1 快照仍可正常游戏（存档绑定不串快照）
    fireEvent.click(screen.getByRole('button', { name: '玩家试玩' }));
    await waitFor(() =>
      expect(screen.getByTestId('player-scene-title').textContent).toContain('雾锁村口'),
    );
  }, 30000);
});

describe('发布版本迁移端到端', () => {
  it('改名发布 → 声明合同 → 两种预览 → 取消/确认/幂等 → 读迁移档并按新规则再走一步', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '载入示例《雾灯塔》' }));
    await screen.findByRole('img', { name: '故事场景连线图' });

    // 1. 发布 v1
    fireEvent.click(screen.getByRole('button', { name: '发布快照' }));
    await screen.findByText(/已发布 v1 不可变快照/);

    // 2. 玩家进入 v1，走一步（村口→黑森林）并存档
    fireEvent.click(screen.getByRole('button', { name: '玩家试玩' }));
    fireEvent.click(await screen.findByRole('button', { name: '进入' }));
    await screen.findByTestId('player-scene-title');
    fireEvent.click(screen.getByRole('button', { name: /走进黑森林/ }));
    await screen.findByText(/已走 1 步/);
    fireEvent.click(screen.getByRole('button', { name: '保存进度' }));
    await screen.findByText(/进度已保存/);

    // 3. 作者改稿：火把仅改名（id 不变），发布 v2
    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    fireEvent.click(screen.getByRole('button', { name: '物品与标记' }));
    const nameInputs = screen.getAllByLabelText('物品名称');
    fireEvent.change(nameInputs[0], { target: { value: '火把（新名）' } });
    fireEvent.click(screen.getByRole('button', { name: '发布快照' }));
    await screen.findByText(/已发布 v2 不可变快照/);

    // 4. 在发布页声明 v1→v2 迁移合同（默认按 id 预填，火把改名自动保住）
    fireEvent.click(screen.getByRole('button', { name: /发布与作品/ }));
    const sourceSelect = screen.getByLabelText('旧版本') as HTMLSelectElement;
    const targetSelect = screen.getByLabelText('新版本') as HTMLSelectElement;
    fireEvent.change(sourceSelect, { target: { value: sourceSelect.options[1].value } });
    fireEvent.change(targetSelect, { target: { value: targetSelect.options[2].value } });
    fireEvent.click(await screen.findByRole('button', { name: '保存迁移合同' }));
    expect(await screen.findByText('映射版本有效')).toBeTruthy();

    // 5. 进入版本迁移中心，选中旧档与合同
    fireEvent.click(screen.getByRole('button', { name: '版本迁移' }));
    await screen.findByText('版本迁移中心');
    // 存档与合同是异步从 IndexedDB 拉取，先等旧档单选框出现
    await waitFor(() => expect(screen.getAllByRole('radio').length).toBeGreaterThanOrEqual(1));
    let radios = screen.getAllByRole('radio');
    fireEvent.click(radios[0]); // 选中唯一旧档
    await waitFor(() => expect(screen.getAllByRole('radio').length).toBeGreaterThan(1));
    radios = screen.getAllByRole('radio');
    fireEvent.click(radios[radios.length - 1]); // 选中合同

    // 6. 直接转换预览：可迁移、状态差异可见且火把保住
    fireEvent.click(screen.getByRole('button', { name: '预览直接转换' }));
    await screen.findByText(/迁移预览 · 直接转换合同/);
    expect(screen.getByText('可迁移')).toBeTruthy();
    expect(screen.getByText(/并非原经历的“无损恢复”|并非原经历的无损恢复/)).toBeTruthy();
    expect(screen.getAllByText(/火把/).length).toBeGreaterThan(0);
    // 取消不碰原档
    fireEvent.click(screen.getByRole('button', { name: /取消（不改动原档）/ }));
    await waitFor(() => expect(screen.queryByText(/迁移预览 ·/)).toBeNull());

    // 7. 选择重放预览：逐步记录可见、同样可迁移
    fireEvent.click(screen.getByRole('button', { name: '预览选择重放' }));
    await screen.findByText(/迁移预览 · 选择重放合同/);
    expect(screen.getByText('可迁移')).toBeTruthy();
    expect(screen.getByText(/重放逐步记录/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /取消（不改动原档）/ }));

    // 8. 重新直接转换并确认，另建新档
    fireEvent.click(screen.getByRole('button', { name: '预览直接转换' }));
    await screen.findByText(/迁移预览 · 直接转换合同/);
    fireEvent.click(screen.getByRole('button', { name: '确认采用此合同并另建新档' }));
    await screen.findByText(/已另建迁移档/);

    // 9. 重复确认：幂等，不重复执行效果
    fireEvent.click(screen.getByRole('button', { name: '确认采用此合同并另建新档' }));
    await screen.findByText(/幂等返回已有迁移档/);

    // 10. 进入新版本，读取迁移档，查看来源，再真正走一步验证符合新规则
    fireEvent.click(screen.getByRole('button', { name: '进入新版本试玩迁移档' }));
    await screen.findByText(/\[迁移·直接转换\]/);
    // 等待存档列表刷新完成，只点绑定匹配的可用“读取”，避开切换快照瞬间残留的禁用按钮
    const enabledRead = await waitFor(() => {
      const btn = screen
        .getAllByRole('button', { name: '读取' })
        .find((b) => !b.hasAttribute('disabled'));
      if (!btn) throw new Error('迁移档读取按钮尚未就绪');
      return btn;
    });
    fireEvent.click(enabledRead);
    await screen.findByText('迁移来源');
    expect(screen.getAllByText(/直接转换/).length).toBeGreaterThan(0);
    // 迁移后落点是黑森林（场景映射保住进度），背包仍有 1 火把
    expect(screen.getByTestId('player-scene-title').textContent).toContain('黑森林岔路');
    // 再走一步：在新版引擎下执行一个真实选择
    fireEvent.click(screen.getByRole('button', { name: /在朽木上掰下一截火把/ }));
    await screen.findByText(/已走 2 步/);
  }, 30000);

  it('作者把当前场景映射留空时，直接转换预览停在冲突且禁止确认建仓', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '载入示例《雾灯塔》' }));
    await screen.findByRole('img', { name: '故事场景连线图' });
    fireEvent.click(screen.getByRole('button', { name: '发布快照' }));
    await screen.findByText(/已发布 v1 不可变快照/);

    // 玩家走到黑森林并存档（旧档当前场景为 forest）
    fireEvent.click(screen.getByRole('button', { name: '玩家试玩' }));
    fireEvent.click(await screen.findByRole('button', { name: '进入' }));
    await screen.findByTestId('player-scene-title');
    fireEvent.click(screen.getByRole('button', { name: /走进黑森林/ }));
    await screen.findByText(/已走 1 步/);
    fireEvent.click(screen.getByRole('button', { name: '保存进度' }));
    await screen.findByText(/进度已保存/);

    // 作者改名干粮后发布 v2
    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    fireEvent.click(screen.getByRole('button', { name: '物品与标记' }));
    const nameInputs = screen.getAllByLabelText('物品名称');
    fireEvent.change(nameInputs[1], { target: { value: '干粮（新名）' } });
    fireEvent.click(screen.getByRole('button', { name: '发布快照' }));
    await screen.findByText(/已发布 v2 不可变快照/);

    // 声明合同时，故意把 forest 的场景映射改成“无映射”
    fireEvent.click(screen.getByRole('button', { name: /发布与作品/ }));
    const sourceSelect = screen.getByLabelText('旧版本') as HTMLSelectElement;
    const targetSelect = screen.getByLabelText('新版本') as HTMLSelectElement;
    fireEvent.change(sourceSelect, { target: { value: sourceSelect.options[1].value } });
    fireEvent.change(targetSelect, { target: { value: targetSelect.options[2].value } });
    const forestMap = (await screen.findByLabelText('场景映射 forest')) as HTMLSelectElement;
    fireEvent.change(forestMap, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '保存迁移合同' }));
    await screen.findByText('映射版本有效');

    // 迁移中心：直接转换预览必须停在 UNMAPPED_SCENE 冲突，确认按钮禁用
    fireEvent.click(screen.getByRole('button', { name: '版本迁移' }));
    await screen.findByText('版本迁移中心');
    await waitFor(() => expect(screen.getAllByRole('radio').length).toBeGreaterThanOrEqual(1));
    let radios = screen.getAllByRole('radio');
    fireEvent.click(radios[0]);
    await waitFor(() => expect(screen.getAllByRole('radio').length).toBeGreaterThan(1));
    radios = screen.getAllByRole('radio');
    fireEvent.click(radios[radios.length - 1]);
    fireEvent.click(screen.getByRole('button', { name: '预览直接转换' }));
    await screen.findByText('停在冲突');
    expect(screen.getByText(/UNMAPPED_SCENE/)).toBeTruthy();
    const confirmBtn = screen.getByRole('button', { name: '确认采用此合同并另建新档' });
    expect(confirmBtn.hasAttribute('disabled')).toBe(true);
  }, 30000);
});

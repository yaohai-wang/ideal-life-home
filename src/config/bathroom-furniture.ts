import type { CatalogItem } from './catalog';
export type BathroomFurnitureKind = 'bath-basin' | 'bath-toilet' | 'bath-paper-holder' | 'bath-bin' | 'bath-brush' | 'bath-storage' | 'bath-basket' | 'bath-appliance' | 'bath-mirror' | 'bath-towel-rack' | 'bath-shower' | 'bath-tub';
const bathroomDetails: Record<string, {
    description: string;
    searchKeywords?: string[];
}> = {
    'bath-basin-pedestal': { description: '独立陶瓷柱盆，含洗脸盆与水龙头。', searchKeywords: ['洗手盆', '洗脸盆', '柱盆', '水龙头', '洗漱台'] },
    'bath-vanity-floor': { description: '落地浴室柜，含洗脸盆、台面和水龙头。', searchKeywords: ['洗脸盆', '洗手盆', '台面', '水龙头', '浴室柜', '洗漱台'] },
    'bath-vanity-floating': { description: '悬空浴室柜，含洗脸盆、台面和水龙头，建议靠墙摆放。', searchKeywords: ['洗脸盆', '洗手盆', '台面', '水龙头', '浴室柜', '洗漱台', '壁挂'] },
    'bath-toilet': { description: '带水箱的陶瓷坐便器。', searchKeywords: ['坐便器', '卫生间'] },
    'bath-squat-toilet': { description: '低矮陶瓷蹲便器，搭配独立冲水箱。', searchKeywords: ['蹲坑', '卫生间'] },
    'bath-paper-holder': { description: '带卷纸的黄铜纸架，建议靠墙摆放。', searchKeywords: ['卫生纸', '厕纸', '纸巾架'] },
    'bath-bin': { description: '带脚踏板的浴室小垃圾桶。' },
    'bath-brush': { description: '清洁马桶刷与配套收纳座。' },
    'bath-niche': { description: '壁龛造型收纳格，建议靠墙摆放。', searchKeywords: ['置物格', '壁挂', '收纳'] },
    'bath-side-cabinet': { description: '适合放在洗手台或马桶旁的小型收纳柜。', searchKeywords: ['边柜', '小柜', '小型收纳柜'] },
    'bath-tall-cabinet': { description: '可收纳浴巾与洗护用品的浴室高柜。' },
    'bath-wall-cabinet': { description: '壁挂式浴室吊柜，建议靠墙摆放。', searchKeywords: ['壁挂', '收纳柜'] },
    'bath-shelves': { description: '放置毛巾和洗护用品的开放层板，建议靠墙摆放。', searchKeywords: ['置物架', '搁板', '壁挂'] },
    'laundry-basket': { description: '收集待洗衣物的藤编脏衣篮。', searchKeywords: ['洗衣篮', '衣物篮'] },
    'washer-front': { description: '前开门滚筒洗衣机，适合浴室洗衣区。', searchKeywords: ['洗衣机', '前开门', '洗衣房', '洗衣区'] },
    'washer-top': { description: '上开盖波轮洗衣机，适合小型洗衣区。', searchKeywords: ['洗衣机', '上开盖', '洗衣房', '洗衣区'] },
    dryer: { description: '独立滚筒烘干机，可与洗衣机并排摆放。', searchKeywords: ['干衣机', '洗衣房', '洗衣区'] },
    'laundry-tower': { description: '下层洗衣机与上层烘干机组成的洗烘叠放组合。', searchKeywords: ['洗衣机', '烘干机', '洗烘叠放组合', '洗烘套装', '洗衣房'] },
    'bath-mirror': { description: '黄铜圆框浴室镜，建议靠墙摆放。', searchKeywords: ['镜子', '洗漱镜', '壁挂'] },
    'bath-towel-rack': { description: '搭配浴巾的双层落地毛巾架。', searchKeywords: ['浴巾架'] },
    'bath-shower': { description: '包含顶喷和手持喷头的淋浴花洒，建议靠墙摆放。', searchKeywords: ['淋浴器', '淋浴喷头'] },
    'bath-tub': { description: '带龙头的独立式浴缸。', searchKeywords: ['泡澡', '水龙头'] },
};
function bathroomPiece(id: string, name: string, model: BathroomFurnitureKind, price: number, color = '#e3e5dd', accent = '#708783', variant?: string, width = 1): CatalogItem {
    return {
        id: `cottage-${id}`,
        name,
        model,
        ...bathroomDetails[id],
        collection: "浴室与洗衣",
        category: 'furniture',
        price,
        width,
        height: 1,
        color,
        accent,
        variant,
    };
}
export const bathroomFurniture: CatalogItem[] = [
    bathroomPiece('bath-basin-pedestal', '陶瓷独立柱式洗脸盆', 'bath-basin', 65, '#e5e8e2', '#869a97', 'pedestal'),
    bathroomPiece('bath-vanity-floor', '橡木落地台面洗手盆柜', 'bath-basin', 105, '#b9936b', '#72543a', 'floor', 2),
    bathroomPiece('bath-vanity-floating', '青绿悬空台面洗手盆柜', 'bath-basin', 110, '#8daaa1', '#536f66', 'floating', 2),
    bathroomPiece('bath-toilet', '陶瓷坐式马桶', 'bath-toilet', 75, '#e9eae1', '#98a7a0', 'seated'),
    bathroomPiece('bath-squat-toilet', '陶瓷蹲便器', 'bath-toilet', 60, '#e2e7de', '#8b9d95', 'squat'),
    bathroomPiece('bath-paper-holder', '黄铜卷纸架', 'bath-paper-holder', 20, '#bc9b62', '#7b633b'),
    bathroomPiece('bath-bin', '脚踏浴室垃圾桶', 'bath-bin', 25, '#94aaa4', '#5b746d'),
    bathroomPiece('bath-brush', '马桶刷与收纳座', 'bath-brush', 15, '#d8dfd5', '#788e83'),
    bathroomPiece('bath-niche', '瓷砖壁龛收纳格', 'bath-storage', 35, '#b3c4b9', '#6c8b7c', 'niche'),
    bathroomPiece('bath-side-cabinet', '浴室窄缝收纳柜', 'bath-storage', 45, '#c6b392', '#8b7859', 'side'),
    bathroomPiece('bath-tall-cabinet', '橡木浴室高柜', 'bath-storage', 85, '#aa8156', '#6c4d30', 'tall'),
    bathroomPiece('bath-wall-cabinet', '青绿浴室吊柜', 'bath-storage', 55, '#96aaa0', '#5e786b', 'wall'),
    bathroomPiece('bath-shelves', '原木浴室开放层板', 'bath-storage', 40, '#b8976e', '#7a5f40', 'shelves', 2),
    bathroomPiece('laundry-basket', '藤编脏衣篮', 'bath-basket', 30, '#b5976b', '#7b6242'),
    bathroomPiece('washer-front', '奶白滚筒洗衣机', 'bath-appliance', 120, '#dedfd5', '#607a76', 'front'),
    bathroomPiece('washer-top', '青绿波轮洗衣机', 'bath-appliance', 95, '#b2c7bc', '#627f72', 'top'),
    bathroomPiece('dryer', '奶油滚筒烘干机', 'bath-appliance', 110, '#e1d9c6', '#8e9e96', 'dryer'),
    bathroomPiece('laundry-tower', '洗衣机烘干机叠放组合', 'bath-appliance', 190, '#dde2d9', '#667f77', 'tower'),
    bathroomPiece('bath-mirror', '黄铜圆框浴室镜', 'bath-mirror', 40, '#b89b65', '#6c867f'),
    bathroomPiece('bath-towel-rack', '双层浴室毛巾架', 'bath-towel-rack', 30, '#b79d70', '#688779'),
    bathroomPiece('bath-shower', '复古淋浴花洒', 'bath-shower', 80, '#bda777', '#7c6b4d'),
    bathroomPiece('bath-tub', '奶油独立浴缸', 'bath-tub', 140, '#e4e4d7', '#99b4aa', undefined, 2),
];

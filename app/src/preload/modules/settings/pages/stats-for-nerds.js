// Look of the Stats for nerds panel.
'use strict'
module.exports={
    id:'stats_for_nerds',
    title:locale=>locale.subtitle_translation.stats_page_title,
    rows:(settings,locale)=>[
        {type:'choice',key:'stats_scale',options:[100,85,70,60,50,40],format:v=>v+'%',
            title:locale.subtitle_translation.stats_size_title,description:locale.subtitle_translation.stats_size_description},
        {type:'choice',key:'stats_opacity',options:[100,85,70,55,40],format:v=>v+'%',
            title:locale.subtitle_translation.stats_opacity_title,description:locale.subtitle_translation.stats_opacity_description},
        {type:'choice',key:'stats_width',options:[0,50,45,40,38,36,34,32,30,28,26,24],format:v=>v===0?locale.subtitle_translation.default:locale.subtitle_translation.percent_of_screen.replace('{value}',v),
            title:locale.subtitle_translation.stats_width_title,description:locale.subtitle_translation.stats_width_description},
        {type:'choice',key:'stats_corner',options:['right','left'],format:v=>v==='left'?locale.subtitle_translation.top_left:locale.subtitle_translation.top_right,
            title:locale.subtitle_translation.stats_corner_title,description:locale.subtitle_translation.stats_corner_description}
    ]
}
